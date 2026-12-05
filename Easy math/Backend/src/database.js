import mongoose from "mongoose";
import { config } from "./config.js";

mongoose.set("bufferCommands", false);

export async function connectDatabase() {
  if (!config.mongoUri) return false;

  try {
    await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5_000 });
    console.log("Connected to MongoDB.");
    return true;
  } catch {
    console.error("MongoDB connection failed. Check MONGODB_URI and Atlas network access.");
    return false;
  }
}

export function databaseStatus() {
  if (!config.mongoUri) return "not_configured";
  return mongoose.connection.readyState === 1 ? "ok" : "unavailable";
}

export function databaseReady() {
  return databaseStatus() === "ok";
}

export async function getLocalUserId() {
  const user = await mongoose.model("User").findOneAndUpdate(
    { email: "local@mathmind.invalid" },
    {
      $setOnInsert: {
        name: "Local User",
        preferences: { explanationLevel: "detailed", saveHistory: true },
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return user._id;
}
