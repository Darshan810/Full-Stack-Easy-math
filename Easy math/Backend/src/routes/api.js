import { Router } from "express";
import multer from "multer";
import mongoose from "mongoose";
import { z } from "zod";
import { config } from "../config.js";
import { databaseReady, databaseStatus } from "../database.js";
import { CloudModelError, finalReviewWithCloud, understandInput } from "../services/cloud-model.js";
import { loginAsGuest, loginUser, registerUser, requireAdmin, requireAuth } from "../services/auth.js";
import {
  clearUserHistory,
  deleteHistoryItem,
  ensureProblemRecord,
  getAdminOverview,
  getDraftCheckpoint,
  getHistory,
  getProblemWithDetails,
  getStoredImage,
  getStoredImages,
  markDraftMerged,
  saveDraftCheckpoint,
  savePendingImage,
  saveProblemSolution,
  saveVisualization,
} from "../services/persistence.js";
import { validateVisualization } from "../services/visualization.js";
import { verifySolution } from "../services/verification.js";
import { verifyWithSympyOrMathjs } from "../services/sympy-verifier.js";
import { checkLimiteHealth, solveWithLimite } from "../services/limite.js";
import { searchSolutionEvidence, WebSearchError } from "../services/web-search.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 3, fields: 3, parts: 6 },
  fileFilter: (_req, file, callback) => {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.mimetype)) {
      return callback(new Error("Upload a PNG, JPEG, or WebP image."));
    }
    callback(null, true);
  },
});

const solveFieldsSchema = z.object({
  problem: z.string().trim().max(4_000).optional(),
  text: z.string().trim().max(4_000).optional(),
  problemId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
}).strict();

function sendValidationError(res, error) {
  return res.status(400).json({
    error: "Request validation failed.",
    issues: error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
  });
}

function imageSignatureMatches(file) {
  const { buffer, mimetype } = file;
  if (mimetype === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimetype === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimetype === "image/webp") return buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  return false;
}

function toImageInput(stored) {
  if (!stored) return null;
  const buffer = Buffer.isBuffer(stored.data) ? stored.data : Buffer.from(stored.data?.buffer ?? stored.data);
  return {
    buffer,
    mimetype: stored.contentType,
    originalname: stored.filename,
    size: stored.size,
  };
}

function databaseUnavailable(res) {
  return res.status(503).json({ error: "MongoDB is unavailable. Check MONGODB_URI and database access." });
}

router.get("/health", async (_req, res) => {
  const database = databaseStatus();
  const isLocalCloud = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(config.cloudBaseUrl);
  const cloudModel = config.cloudProvider === "agy-cli"
    ? "configured"
    : config.cloudBaseUrl && config.cloudModel && (config.cloudApiKey || isLocalCloud)
      ? "configured"
      : "not_configured";
  const webSearch = config.tavilyApiKey || config.cloudProvider === "agy-cli" ? "configured" : "optional";
  let mathSpecialist = "unavailable";
  try {
    await checkLimiteHealth();
    mathSpecialist = "ok";
  } catch {
    // Health remains diagnostic; solve requests return the specific Limite error.
  }
  const healthy = database === "ok" && cloudModel === "configured" && mathSpecialist === "ok";
  return res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "degraded",
    services: { api: "ok", database, cloudModel, mathSpecialist, webSearch },
  });
});

router.post("/auth/register", async (req, res) => {
  const { name, email, password } = req.body ?? {};
  const result = await registerUser({ name, email, password });
  return res.status(201).json(result);
});

router.post("/auth/login", async (req, res) => {
  const { identifier, email, password } = req.body ?? {};
  const result = await loginUser({ identifier: identifier ?? email, password });
  return res.json(result);
});

router.post("/auth/guest", async (_req, res) => {
  const result = await loginAsGuest();
  return res.status(201).json(result);
});

router.get("/auth/me", requireAuth, (req, res) => {
  return res.json({ user: req.user });
});

router.get("/admin/overview", requireAdmin, async (_req, res) => {
  if (!databaseReady()) return databaseUnavailable(res);
  const overview = await getAdminOverview();
  return res.json(overview);
});

async function handleSolve(req, res, { imageRequired = false, stream = false } = {}) {
  const fields = solveFieldsSchema.safeParse(req.body ?? {});
  if (!fields.success) return sendValidationError(res, fields.error);

  const { problemId } = fields.data;
  let effectiveProblemId = problemId;
  const uploadedFiles = Array.isArray(req.files) ? req.files : (req.file ? [req.file] : []);
  const typedText = (fields.data.text ?? fields.data.problem ?? "").trim();
  if (!typedText && uploadedFiles.length === 0 && !problemId) {
    return res.status(400).json({ error: "Send text, up to 3 images, or both." });
  }
  if (imageRequired && uploadedFiles.length === 0) return res.status(400).json({ error: "Attach at least one image in the 'image' field." });
  if (problemId && !databaseReady()) return databaseUnavailable(res);
  if (problemId && !mongoose.isValidObjectId(problemId)) return res.status(400).json({ error: "Invalid problem ID." });

  for (const file of uploadedFiles) {
    if (!imageSignatureMatches(file)) {
      return res.status(415).json({ error: "The file content does not match a supported image type." });
    }
  }

  let sseStarted = false;
  const emit = (event, data) => {
    if (!stream || res.writableEnded) return;
    if (!sseStarted) {
      sseStarted = true;
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const sendError = (status, message) => {
    if (sseStarted) {
      emit("error", { status, error: message });
      return res.end();
    }
    return res.status(status).json({ error: message });
  };

  const userId = req.user?.userId;
  let existing = null;
  let storedImages = [];
  if (problemId) {
    existing = await getProblemWithDetails(problemId, userId);
    if (!existing) return res.status(404).json({ error: "Problem was not found in this local history." });
    if (uploadedFiles.length === 0) {
      storedImages = (await getStoredImages(problemId, userId)).map(toImageInput).filter(Boolean);
    }
  }

  const images = uploadedFiles.length > 0 ? uploadedFiles : storedImages;
  const hasImages = images.length > 0;
  if (
    existing && storedImages.length > 0 && uploadedFiles.length === 0 && !typedText &&
    ["processing", "needs_confirmation"].includes(existing.status)
  ) {
    return res.status(400).json({ error: "Enter or confirm the image transcription before solving." });
  }
  if (!typedText && !hasImages && existing?.normalizedProblem) {
    return res.status(400).json({ error: "Provide the confirmed problem text before solving." });
  }

  let normalizedProblem = typedText || existing?.normalizedProblem || "";
  let confidence = hasImages ? 1 : null;
  let notes = "";
  let orchestrationModel = "text-input";

  // A newly uploaded image is interpreted with typed context, if supplied.
  // A saved low-confidence image is not transcribed again until the user confirms its text.
  try {
    if (stream) emit("stage", { stage: "normalizing", label: "Reading and normalizing problem..." });

    if (uploadedFiles.length > 0) {
      try {
        const initialRecord = await savePendingImage({
          userId,
          problemId: effectiveProblemId,
          recognizedText: typedText || "Image received; transcription is in progress.",
          filename: uploadedFiles[0].originalname,
          originalText: typedText,
          images: uploadedFiles,
          status: "processing",
        });
        if (initialRecord.notFound) return sendError(404, "Problem was not found in this local history.");
        effectiveProblemId = initialRecord.problemId ?? effectiveProblemId;
      } catch {
        console.error("Could not save the uploaded image before processing.");
      }

      const understood = await understandInput({ text: typedText, images: uploadedFiles });
      if (understood.isValidProblem === false) {
        if (effectiveProblemId) {
          await deleteHistoryItem(effectiveProblemId, userId).catch(() => {});
        }
        return sendError(400, "Not Valid problem");
      }
      normalizedProblem = understood.normalizedProblem;
      confidence = understood.confidence;
      notes = understood.notes;
      orchestrationModel = understood.model;

      if (understood.needsConfirmation) {
        let persistence = { saved: false, problemId: null };
        try {
          persistence = await savePendingImage({
            userId,
            problemId: effectiveProblemId,
            recognizedText: normalizedProblem,
            filename: uploadedFiles[0].originalname,
            originalText: typedText,
            images: uploadedFiles,
          });
        } catch {
          console.error("Could not save the image awaiting confirmation.");
        }
        if (persistence.notFound) return sendError(404, "Problem was not found in this local history.");
        const confirmPayload = {
          problemId: persistence.problemId,
          saved: persistence.saved,
          status: "needs_confirmation",
          requiresConfirmation: true,
          recognizedText: normalizedProblem,
          confidence,
          notes,
          imageCount: uploadedFiles.length,
          solution: null,
          model: { orchestrator: orchestrationModel },
        };
        if (stream) {
          emit("final", confirmPayload);
          return res.end();
        }
        return res.json(confirmPayload);
      }
    } else if (typedText && !existing) {
      try {
        const understood = await understandInput({ text: typedText, image: null });
        if (understood.isValidProblem === false) {
          return sendError(400, "Not Valid problem");
        }
        normalizedProblem = understood.normalizedProblem;
        notes = understood.notes;
        orchestrationModel = understood.model;
      } catch {
        console.warn("Text normalization failed; falling back to raw typed input.");
        normalizedProblem = typedText;
      }
    }

    if (!normalizedProblem) return sendError(400, "The problem could not be read. Please enter or confirm its text.");

    emit("normalized", { problem: normalizedProblem, notes });

    const inputType = hasImages ? (typedText ? "text_image" : "image") : "text";
    if (!effectiveProblemId) {
      try {
        effectiveProblemId = await ensureProblemRecord({
          userId,
          problemId: effectiveProblemId,
          problem: normalizedProblem,
          originalInput: typedText || existing?.originalInput || "Image upload",
          inputType,
        });
      } catch (err) {
        console.warn("[MathMind][Solve] Could not pre-create Problem record:", err.message);
      }
    }

    const isSimpleSymbolic = !hasImages && normalizedProblem.length <= 40 && !/[a-zA-Z]{4,}/.test(normalizedProblem);

    emit("stage", { stage: "solving", label: "Limite 1B is solving step by step..." });
    console.log(`[MathMind][Solve] Starting solve (simpleSymbolic=${isSimpleSymbolic}, imageCount=${images.length}, textLen=${typedText.length})`);

    const [draft, initialSearch] = await Promise.all([
      solveWithLimite(normalizedProblem, {
        onPartialDraft: async ({ part1Text, lastEquation, recoveryStrategy }) => {
          const part1Steps = part1Text
            .split(/\n{2,}/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(-6);
          emit("draft_part1", {
            problemId: effectiveProblemId,
            steps: part1Steps,
            lastEquation,
            recoveryStrategy,
          });
          emit("stage", { stage: "recovering", label: "Saving Part 1 checkpoint & completing Part 2..." });
          if (!effectiveProblemId) return;
          await saveDraftCheckpoint({
            userId,
            problemId: effectiveProblemId,
            part1Text,
            lastEquation,
            recoveryStrategy,
            status: "partial",
          });
          console.log(`[MathMind][Draft] Saved Part 1 checkpoint to MongoDB (problemId=${effectiveProblemId}, strategy=${recoveryStrategy}).`);
        },
      }),
      isSimpleSymbolic
        ? Promise.resolve({
          query: normalizedProblem,
          checkedAt: new Date().toISOString(),
          status: "no_results",
          sources: [],
          useAgyBuiltin: config.cloudProvider === "agy-cli",
        })
        : searchSolutionEvidence(normalizedProblem, { finalAnswer: "" }),
    ]);

    let savedDraft = null;
    if (draft.clipped && effectiveProblemId) {
      try {
        await saveDraftCheckpoint({
          userId,
          problemId: effectiveProblemId,
          part1Text: draft.part1Text,
          lastEquation: draft.lastEquation,
          part2Text: draft.part2Text,
          recoveryStrategy: draft.recoveryStrategy,
          status: "partial",
        });
        savedDraft = await getDraftCheckpoint(effectiveProblemId, userId);
        if (savedDraft) {
          console.log(`[MathMind][Draft] Revisited saved Part 1 checkpoint from MongoDB (problemId=${effectiveProblemId}) for stitching.`);
        }
      } catch (err) {
        console.warn("[MathMind][Draft] Could not revisit saved draft checkpoint:", err.message);
      }
    }

    emit("stage", { stage: "verifying", label: "Checking with math engine..." });
    const preCheck = await verifyWithSympyOrMathjs(normalizedProblem, draft.solution);
    const useFastPath = !draft.clipped && !hasImages && preCheck.status === "verified" && draft.solution.steps.length > 0;

    let reviewed;
    let deterministic = preCheck;
    if (useFastPath) {
      console.log(`[MathMind][Solve] Fast-path verified by ${preCheck.tool}; skipping heavy AGY final review & web search.`);
      reviewed = {
        solution: draft.solution,
        review: {
          status: "verified",
          notes: `Fast-path: deterministically verified by ${preCheck.tool}.`,
          sourceIndexes: [],
        },
        webSearch: initialSearch,
        model: "fast-path",
      };
    } else {
      if (stream && draft.solution?.steps?.length > 0) {
        emit("draft_part1", {
          problemId: effectiveProblemId,
          steps: draft.solution.steps,
          lastEquation: draft.lastEquation || "",
          recoveryStrategy: draft.recoveryStrategy || "none",
        });
      }
      const searchEvidence = isSimpleSymbolic
        ? await searchSolutionEvidence(normalizedProblem, draft.solution)
        : initialSearch;
      emit("stage", { stage: "reviewing", label: "AGY is reviewing & stitching steps..." });
      console.log(`[MathMind][Solve] Running AGY final review (fastPath=false)...`);
      reviewed = await finalReviewWithCloud({
        typedText,
        normalizedProblem,
        draftSolution: draft.solution,
        images,
        searchEvidence,
        savedDraft,
      });
      deterministic = await verifyWithSympyOrMathjs(normalizedProblem, reviewed.solution);
    }

    const verification = {
      ...deterministic,
      cloudReview: reviewed.review,
      webSearch: reviewed.webSearch,
    };
    const model = `${draft.model}; final review: ${reviewed.model}`;

    let persistence = { saved: false, problemId: null };
    try {
      persistence = await saveProblemSolution({
        userId,
        problem: normalizedProblem,
        originalInput: typedText || existing?.originalInput || "Image upload",
        inputType,
        solution: reviewed.solution,
        verification,
        model,
        problemId: effectiveProblemId,
        images: uploadedFiles,
      });
      if (draft.clipped && persistence.problemId) {
        await markDraftMerged(persistence.problemId, userId);
        console.log(`[MathMind][Draft] Marked checkpoint merged (problemId=${persistence.problemId}).`);
      }
    } catch {
      console.error("Could not save the completed solution.");
    }
    if (persistence.notFound) return sendError(404, "Problem was not found in this local history.");

    const finalPayload = {
      problemId: persistence.problemId,
      saved: persistence.saved,
      status: "solved",
      inputType,
      imageCount: images.length,
      problem: normalizedProblem,
      solution: reviewed.solution,
      verification,
      sources: reviewed.webSearch.sources,
      confidence,
      notes,
      model: { mathSpecialist: draft.model, orchestratorAndReviewer: reviewed.model },
    };

    if (stream) {
      emit("final", finalPayload);
      return res.end();
    }
    return res.json(finalPayload);
  } catch (error) {
    if (sseStarted) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      return sendError(status, error?.message || "An unexpected server error occurred.");
    }
    throw error;
  }
}

router.post("/problems/solve", requireAuth, upload.array("image", 3), async (req, res) => handleSolve(req, res));
router.post("/problems/solve-stream", requireAuth, upload.array("image", 3), async (req, res) => handleSolve(req, res, { stream: true }));
router.post("/problems/solve-image", requireAuth, upload.array("image", 3), async (req, res) => handleSolve(req, res, { imageRequired: true }));

router.get("/problems/:id/image", requireAuth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid problem ID." });
  if (!databaseReady()) return databaseUnavailable(res);
  const parsedIndex = Number.parseInt(req.query.index ?? "0", 10);
  const imageIndex = Number.isInteger(parsedIndex) && parsedIndex >= 0 && parsedIndex <= 2 ? parsedIndex : 0;
  let image;
  try {
    image = await getStoredImage(req.params.id, imageIndex, req.user.userId);
  } catch {
    return databaseUnavailable(res);
  }
  if (!image) return res.status(404).json({ error: "Image not found." });
  const data = Buffer.isBuffer(image.data) ? image.data : Buffer.from(image.data?.buffer ?? image.data);
  res.setHeader("Content-Type", image.contentType);
  res.setHeader("Content-Length", String(data.length));
  res.setHeader("Cache-Control", "private, no-store");
  return res.send(data);
});

router.get("/problems/:id", requireAuth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid problem ID." });
  if (!databaseReady()) return databaseUnavailable(res);
  let problem;
  try {
    problem = await getProblemWithDetails(req.params.id, req.user.userId);
  } catch {
    return databaseUnavailable(res);
  }
  if (!problem) return res.status(404).json({ error: "Problem not found." });
  return res.json(problem);
});

router.get("/history", requireAuth, async (req, res) => {
  if (!databaseReady()) return databaseUnavailable(res);
  const limit = Number.parseInt(req.query.limit ?? "25", 10);
  const page = Number.parseInt(req.query.page ?? "1", 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(page) || page < 1) {
    return res.status(400).json({ error: "Use page >= 1 and limit from 1 to 100." });
  }
  try {
    const items = await getHistory({ userId: req.user.userId, limit, skip: (page - 1) * limit });
    return res.json({ items, page, limit });
  } catch {
    return databaseUnavailable(res);
  }
});

router.delete("/history/:id", requireAuth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid history ID." });
  if (!databaseReady()) return databaseUnavailable(res);
  let deleted;
  try {
    deleted = await deleteHistoryItem(req.params.id, req.user.userId);
  } catch {
    return databaseUnavailable(res);
  }
  if (!deleted) return res.status(404).json({ error: "History entry not found." });
  return res.status(204).end();
});

router.delete("/history", requireAuth, async (req, res) => {
  if (!databaseReady()) return databaseUnavailable(res);
  try {
    const deletedCount = await clearUserHistory(req.user.userId);
    return res.json({ deletedCount });
  } catch {
    return databaseUnavailable(res);
  }
});

router.post("/visualizations", requireAuth, async (req, res) => {
  const result = validateVisualization(req.body);
  if (!result.success) return res.status(400).json({ error: "Invalid visualization specification.", issues: result.issues });
  let persistence = { saved: false, visualizationId: null };
  try {
    persistence = await saveVisualization({ userId: req.user.userId, data: result.data });
  } catch {
    console.error("Could not save visualization.");
  }
  if (persistence.notFound) return res.status(404).json({ error: "Linked problem was not found." });
  return res.status(persistence.saved ? 201 : 200).json({
    visualizationId: persistence.visualizationId,
    saved: persistence.saved,
    type: result.data.type,
    specification: { expressions: result.data.expressions, bounds: result.data.bounds },
  });
});

router.use((error, _req, res, next) => {
  if (error instanceof CloudModelError) return res.status(error.status).json({ error: error.message });
  if (error instanceof WebSearchError) return res.status(error.status).json({ error: error.message });
  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).json({ error: error.code === "LIMIT_FILE_SIZE" ? "Image must be 5 MB or smaller." : error.message });
  }
  if (error?.message?.startsWith("Upload a PNG")) return res.status(415).json({ error: error.message });
  if (Number.isInteger(error?.status)) return res.status(error.status).json({ error: error.message });
  return next(error);
});

export default router;
