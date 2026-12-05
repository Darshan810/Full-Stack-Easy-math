import mongoose from "mongoose";

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, default: "" },
    role: { type: String, enum: ["user", "guest", "admin"], default: "user" },
    guestCode: { type: String, default: null, index: true },
    preferences: {
      explanationLevel: { type: String, enum: ["concise", "detailed"], default: "detailed" },
      saveHistory: { type: Boolean, default: true },
    },
  },
  { timestamps: true },
);

const counterSchema = new Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
});

const problemSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    inputType: { type: String, enum: ["text", "image", "text_image"], required: true },
    originalInput: { type: String, required: true, maxlength: 4_000 },
    normalizedProblem: { type: String, required: true, maxlength: 4_000 },
    status: { type: String, enum: ["processing", "needs_confirmation", "solved"], default: "solved" },
  },
  { timestamps: true },
);

const solutionSchema = new Schema(
  {
    problemId: { type: Schema.Types.ObjectId, ref: "Problem", required: true, unique: true },
    method: { type: String, default: "" },
    steps: { type: [String], default: [] },
    finalAnswer: { type: String, required: true },
    assumptions: { type: [String], default: [] },
    verification: {
      status: { type: String, enum: ["verified", "mismatch", "unsupported", "not_run"], required: true },
      tool: { type: String, default: "" },
      reason: { type: String, default: "" },
      cloudReview: {
        status: { type: String, enum: ["verified", "mismatch", "needs_review", "unavailable"], default: "needs_review" },
        notes: { type: String, default: "" },
        sourceIndexes: { type: [Number], default: [] },
      },
      webSearch: {
        status: { type: String, enum: ["searched", "no_results"], default: "no_results" },
        query: { type: String, default: "" },
        checkedAt: { type: Date, default: null },
        sources: {
          type: [{ title: String, url: String, snippet: String }],
          default: [],
        },
      },
    },
    model: { type: String, default: "" },
  },
  { timestamps: true },
);

const visualizationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    problemId: { type: Schema.Types.ObjectId, ref: "Problem", default: null, index: true },
    type: { type: String, enum: ["cartesian_2d", "polar_2d", "parametric_2d"], required: true },
    specification: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

const imageAssetSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    problemId: { type: Schema.Types.ObjectId, ref: "Problem", required: true, index: true },
    imageIndex: { type: Number, default: 0, min: 0, max: 2 },
    contentType: { type: String, enum: ["image/png", "image/jpeg", "image/webp"], required: true },
    filename: { type: String, default: "upload" },
    size: { type: Number, required: true, max: 5 * 1024 * 1024 },
    data: { type: Buffer, required: true },
  },
  { timestamps: true },
);
imageAssetSchema.index({ problemId: 1, imageIndex: 1 }, { unique: true });

const draftCheckpointSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    problemId: { type: Schema.Types.ObjectId, ref: "Problem", required: true, unique: true, index: true },
    part1Text: { type: String, default: "", maxlength: 20_000 },
    lastEquation: { type: String, default: "", maxlength: 1_000 },
    part2Text: { type: String, default: "", maxlength: 20_000 },
    recoveryStrategy: { type: String, enum: ["none", "strategy_a", "strategy_b"], default: "none" },
    status: { type: String, enum: ["partial", "merged"], default: "partial" },
  },
  { timestamps: true },
);

export const User = mongoose.models.User ?? mongoose.model("User", userSchema);
export const Counter = mongoose.models.Counter ?? mongoose.model("Counter", counterSchema);
export const Problem = mongoose.models.Problem ?? mongoose.model("Problem", problemSchema);
export const Solution = mongoose.models.Solution ?? mongoose.model("Solution", solutionSchema);
export const Visualization = mongoose.models.Visualization ?? mongoose.model("Visualization", visualizationSchema);
export const ImageAsset = mongoose.models.ImageAsset ?? mongoose.model("ImageAsset", imageAssetSchema);
export const DraftCheckpoint = mongoose.models.DraftCheckpoint ?? mongoose.model("DraftCheckpoint", draftCheckpointSchema);
