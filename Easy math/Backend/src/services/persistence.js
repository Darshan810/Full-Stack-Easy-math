import mongoose from "mongoose";
import { databaseReady, getLocalUserId } from "../database.js";
import { DraftCheckpoint, ImageAsset, Problem, Solution, User, Visualization } from "../models.js";

async function resolveUserId(userId) {
  if (userId && mongoose.isValidObjectId(userId)) {
    return new mongoose.Types.ObjectId(userId);
  }
  if (userId === "master-admin") {
    const admin = await User.findOneAndUpdate(
      { email: "shineisadmin@mathmind.local" },
      { $setOnInsert: { name: "Shine (Admin)", role: "admin" } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return admin._id;
  }
  return getLocalUserId();
}

async function replaceProblemImages({ userId, problemId, images }) {
  if (!Array.isArray(images) || images.length === 0) return;
  await ImageAsset.collection.dropIndex("problemId_1").catch(() => {});
  await ImageAsset.deleteMany({ problemId, userId });
  await ImageAsset.insertMany(
    images.slice(0, 3).map((img, index) => ({
      userId,
      problemId,
      imageIndex: index,
      contentType: img.mimetype,
      filename: (img.originalname || `upload-${index + 1}`).slice(0, 180),
      size: img.size,
      data: img.buffer,
    })),
  );
}

export async function saveProblemSolution({
  userId: rawUserId,
  problem,
  solution,
  verification,
  model,
  inputType = "text",
  originalInput = problem,
  problemId,
  image,
  images,
}) {
  if (!databaseReady()) return { saved: false, problemId: null };

  const userId = await resolveUserId(rawUserId);
  let record;

  if (problemId) {
    if (!mongoose.isValidObjectId(problemId)) return { saved: false, problemId: null };
    record = await Problem.findOne({ _id: problemId, userId });
    if (!record) return { saved: false, problemId: null, notFound: true };
    record.inputType = inputType;
    record.originalInput = originalInput.slice(0, 4_000);
    record.normalizedProblem = problem.slice(0, 4_000);
    record.status = "solved";
    await record.save();
  } else {
    record = await Problem.create({
      userId,
      inputType,
      originalInput: originalInput.slice(0, 4_000),
      normalizedProblem: problem.slice(0, 4_000),
      status: "solved",
    });
  }

  try {
    await Solution.findOneAndUpdate(
      { problemId: record._id },
      {
        problemId: record._id,
        method: solution.method,
        steps: solution.steps,
        finalAnswer: solution.finalAnswer || solution.steps?.at(-1) || "See step-by-step derivation.",
        assumptions: solution.assumptions,
        verification,
        model,
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
    const imageList = Array.isArray(images) && images.length > 0 ? images : (image ? [image] : []);
    if (imageList.length > 0) {
      await replaceProblemImages({ userId, problemId: record._id, images: imageList });
    }
  } catch (error) {
    if (!problemId) {
      await Promise.all([
        Solution.deleteOne({ problemId: record._id }),
        Problem.deleteOne({ _id: record._id }),
      ]);
    }
    throw error;
  }

  return { saved: true, problemId: record._id.toString() };
}

export async function savePendingImage({ userId: rawUserId, recognizedText, filename, image, images, originalText, problemId, status = "needs_confirmation" }) {
  if (!databaseReady()) return { saved: false, problemId: null };
  const userId = await resolveUserId(rawUserId);
  let record;
  const imageList = Array.isArray(images) && images.length > 0 ? images : (image ? [image] : []);
  const values = {
    userId,
    inputType: originalText ? "text_image" : "image",
    originalInput: (originalText || `Image upload${filename ? `: ${filename}` : ""}`).slice(0, 4_000),
    normalizedProblem: (recognizedText || "Transcription requires confirmation.").slice(0, 4_000),
    status,
  };
  if (problemId) {
    record = await Problem.findOneAndUpdate({ _id: problemId, userId }, values, { new: true, runValidators: true });
    if (!record) return { saved: false, problemId: null, notFound: true };
  } else {
    record = await Problem.create(values);
  }
  if (imageList.length > 0) {
    try {
      await replaceProblemImages({ userId, problemId: record._id, images: imageList });
    } catch (error) {
      if (!problemId) await Problem.deleteOne({ _id: record._id });
      throw error;
    }
  }
  return { saved: true, problemId: record._id.toString() };
}

export async function getProblemWithDetails(id, rawUserId) {
  if (!databaseReady()) return null;
  const userId = await resolveUserId(rawUserId);
  const problem = await Problem.findOne({ _id: id, userId }).lean();
  if (!problem) return null;
  const [solution, visualizations, images] = await Promise.all([
    Solution.findOne({ problemId: problem._id }).lean(),
    Visualization.find({ problemId: problem._id, userId }).sort({ createdAt: -1 }).lean(),
    ImageAsset.find({ problemId: problem._id, userId }).sort({ imageIndex: 1 }).select("imageIndex contentType filename size createdAt").lean(),
  ]);
  return { ...problem, solution, visualizations, image: images[0] ?? null, images };
}

export async function getStoredImage(id, index = 0, rawUserId) {
  if (!databaseReady()) return null;
  const userId = await resolveUserId(rawUserId);
  const byIndex = await ImageAsset.findOne({ problemId: id, userId, imageIndex: index }).lean();
  if (byIndex || index !== 0) return byIndex;
  return ImageAsset.findOne({ problemId: id, userId }).sort({ imageIndex: 1 }).lean();
}

export async function getStoredImages(id, rawUserId) {
  if (!databaseReady()) return [];
  const userId = await resolveUserId(rawUserId);
  return ImageAsset.find({ problemId: id, userId }).sort({ imageIndex: 1 }).lean();
}

export async function getHistory({ userId: rawUserId, limit, skip }) {
  const userId = await resolveUserId(rawUserId);
  const problems = await Problem.find({ userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean();
  const ids = problems.map((problem) => problem._id);
  const solutions = await Solution.find({ problemId: { $in: ids } }).lean();
  const byProblemId = new Map(solutions.map((solution) => [solution.problemId.toString(), solution]));
  return problems.map((problem) => ({ ...problem, solution: byProblemId.get(problem._id.toString()) ?? null }));
}

export async function ensureProblemRecord({ userId: rawUserId, problemId, problem, originalInput, inputType = "text" }) {
  if (!databaseReady()) return null;
  const userId = await resolveUserId(rawUserId);
  if (problemId && mongoose.isValidObjectId(problemId)) {
    const existing = await Problem.findOne({ _id: problemId, userId }).select("_id").lean();
    if (existing) return existing._id.toString();
  }
  const created = await Problem.create({
    userId,
    inputType,
    originalInput: (originalInput || problem).slice(0, 4_000),
    normalizedProblem: problem.slice(0, 4_000),
    status: "processing",
  });
  return created._id.toString();
}

export async function saveDraftCheckpoint({
  userId: rawUserId,
  problemId,
  part1Text = "",
  lastEquation = "",
  part2Text = "",
  recoveryStrategy = "none",
  status = "partial",
}) {
  if (!databaseReady() || !problemId || !mongoose.isValidObjectId(problemId)) return null;
  const userId = await resolveUserId(rawUserId);
  const update = {
    userId,
    problemId,
    recoveryStrategy,
    status,
  };
  if (part1Text) update.part1Text = part1Text.slice(-20_000);
  if (lastEquation) update.lastEquation = lastEquation.slice(0, 1_000);
  if (part2Text) update.part2Text = part2Text.slice(-20_000);

  return DraftCheckpoint.findOneAndUpdate(
    { problemId, userId },
    update,
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  ).lean();
}

export async function getDraftCheckpoint(problemId, rawUserId) {
  if (!databaseReady() || !problemId || !mongoose.isValidObjectId(problemId)) return null;
  const userId = await resolveUserId(rawUserId);
  return DraftCheckpoint.findOne({ problemId, userId }).lean();
}

export async function markDraftMerged(problemId, rawUserId) {
  if (!databaseReady() || !problemId || !mongoose.isValidObjectId(problemId)) return;
  const userId = await resolveUserId(rawUserId);
  await DraftCheckpoint.updateOne({ problemId, userId }, { $set: { status: "merged" } });
}

export async function deleteHistoryItem(id, rawUserId) {
  const userId = await resolveUserId(rawUserId);
  const problem = await Problem.findOneAndDelete({ _id: id, userId });
  if (!problem) return false;
  await Promise.all([
    Solution.deleteOne({ problemId: problem._id }),
    Visualization.deleteMany({ problemId: problem._id, userId }),
    ImageAsset.deleteMany({ problemId: problem._id, userId }),
    DraftCheckpoint.deleteOne({ problemId: problem._id, userId }),
  ]);
  return true;
}

export async function clearUserHistory(rawUserId) {
  if (!databaseReady()) return 0;
  const userId = await resolveUserId(rawUserId);
  const problems = await Problem.find({ userId }).select("_id").lean();
  const ids = problems.map((p) => p._id);
  if (ids.length === 0) return 0;
  await Promise.all([
    Problem.deleteMany({ userId }),
    Solution.deleteMany({ problemId: { $in: ids } }),
    Visualization.deleteMany({ userId }),
    ImageAsset.deleteMany({ userId }),
    DraftCheckpoint.deleteMany({ userId }),
  ]);
  return ids.length;
}

export async function saveVisualization({ userId: rawUserId, data }) {
  if (!databaseReady()) return { saved: false, visualizationId: null };
  const localUserId = await resolveUserId(rawUserId);
  if (data.problemId) {
    const problem = await Problem.findOne({ _id: data.problemId, userId: localUserId }).select("_id");
    if (!problem) return { saved: false, visualizationId: null, notFound: true };
  }

  const visualization = await Visualization.create({
    userId: localUserId,
    problemId: data.problemId ?? null,
    type: data.type,
    specification: {
      expressions: data.expressions,
      bounds: data.bounds,
    },
  });
  return { saved: true, visualizationId: visualization._id.toString() };
}

export async function getAdminOverview() {
  if (!databaseReady()) return { users: [], totalProblems: 0 };
  const [users, problems, solutions] = await Promise.all([
    User.find({ role: { $ne: "admin" } }).select("name email role guestCode createdAt").sort({ createdAt: -1 }).lean(),
    Problem.find({}).sort({ createdAt: -1 }).limit(300).lean(),
    Solution.find({}).select("problemId finalAnswer method steps assumptions verification model").lean(),
  ]);

  const solByProb = new Map(solutions.map((s) => [s.problemId.toString(), s]));
  const probsByUser = new Map();
  for (const p of problems) {
    const uid = p.userId.toString();
    if (!probsByUser.has(uid)) probsByUser.set(uid, []);
    const sol = solByProb.get(p._id.toString());
    probsByUser.get(uid).push({
      _id: p._id.toString(),
      problem: p.normalizedProblem || p.originalInput,
      originalInput: p.originalInput,
      inputType: p.inputType,
      status: p.status,
      finalAnswer: sol?.finalAnswer || "",
      method: sol?.method || "",
      steps: sol?.steps || [],
      assumptions: sol?.assumptions || [],
      verification: sol?.verification || null,
      model: sol?.model || "",
      createdAt: p.createdAt,
    });
  }

  return {
    totalUsers: users.length,
    totalProblems: problems.length,
    users: users.map((u) => ({
      _id: u._id.toString(),
      name: u.name,
      email: u.email,
      role: u.role,
      guestCode: u.guestCode,
      createdAt: u.createdAt,
      problems: probsByUser.get(u._id.toString()) || [],
    })),
  };
}
