import mongoose from "mongoose";
import { databaseReady, getLocalUserId } from "../database.js";
import { DraftCheckpoint, ImageAsset, Problem, Solution, Visualization } from "../models.js";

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

  const userId = await getLocalUserId();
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

export async function savePendingImage({ recognizedText, filename, image, images, originalText, problemId, status = "needs_confirmation" }) {
  if (!databaseReady()) return { saved: false, problemId: null };
  const userId = await getLocalUserId();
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

export async function getProblemWithDetails(id) {
  if (!databaseReady()) return null;
  const userId = await getLocalUserId();
  const problem = await Problem.findOne({ _id: id, userId }).lean();
  if (!problem) return null;
  const [solution, visualizations, images] = await Promise.all([
    Solution.findOne({ problemId: problem._id }).lean(),
    Visualization.find({ problemId: problem._id, userId }).sort({ createdAt: -1 }).lean(),
    ImageAsset.find({ problemId: problem._id, userId }).sort({ imageIndex: 1 }).select("imageIndex contentType filename size createdAt").lean(),
  ]);
  return { ...problem, solution, visualizations, image: images[0] ?? null, images };
}

export async function getStoredImage(id, index = 0) {
  if (!databaseReady()) return null;
  const userId = await getLocalUserId();
  const byIndex = await ImageAsset.findOne({ problemId: id, userId, imageIndex: index }).lean();
  if (byIndex || index !== 0) return byIndex;
  return ImageAsset.findOne({ problemId: id, userId }).sort({ imageIndex: 1 }).lean();
}

export async function getStoredImages(id) {
  if (!databaseReady()) return [];
  const userId = await getLocalUserId();
  return ImageAsset.find({ problemId: id, userId }).sort({ imageIndex: 1 }).lean();
}

export async function getHistory({ limit, skip }) {
  const userId = await getLocalUserId();
  const problems = await Problem.find({ userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean();
  const ids = problems.map((problem) => problem._id);
  const solutions = await Solution.find({ problemId: { $in: ids } }).lean();
  const byProblemId = new Map(solutions.map((solution) => [solution.problemId.toString(), solution]));
  return problems.map((problem) => ({ ...problem, solution: byProblemId.get(problem._id.toString()) ?? null }));
}

export async function ensureProblemRecord({ problemId, problem, originalInput, inputType = "text" }) {
  if (!databaseReady()) return null;
  const userId = await getLocalUserId();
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
  problemId,
  part1Text = "",
  lastEquation = "",
  part2Text = "",
  recoveryStrategy = "none",
  status = "partial",
}) {
  if (!databaseReady() || !problemId || !mongoose.isValidObjectId(problemId)) return null;
  const userId = await getLocalUserId();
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

export async function getDraftCheckpoint(problemId) {
  if (!databaseReady() || !problemId || !mongoose.isValidObjectId(problemId)) return null;
  const userId = await getLocalUserId();
  return DraftCheckpoint.findOne({ problemId, userId }).lean();
}

export async function markDraftMerged(problemId) {
  if (!databaseReady() || !problemId || !mongoose.isValidObjectId(problemId)) return;
  const userId = await getLocalUserId();
  await DraftCheckpoint.updateOne({ problemId, userId }, { $set: { status: "merged" } });
}

export async function deleteHistoryItem(id) {
  const userId = await getLocalUserId();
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

export async function saveVisualization({ data }) {
  if (!databaseReady()) return { saved: false, visualizationId: null };
  const localUserId = await getLocalUserId();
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
