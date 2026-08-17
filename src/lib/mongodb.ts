import "server-only";

import { MongoClient, type Db } from "mongodb";

const uri = process.env.MONGODB_URI ?? "mongodb://localhost:27017/olympic_chatbot";
const databaseName = process.env.MONGODB_DB ?? "olympic_chatbot";

declare global {
  var __chatbotMongoClientPromise: Promise<MongoClient> | undefined;
}

export async function getDatabase(): Promise<Db> {
  let clientPromise = globalThis.__chatbotMongoClientPromise;
  if (!clientPromise) {
    clientPromise = new MongoClient(uri).connect();
    globalThis.__chatbotMongoClientPromise = clientPromise;
  }
  const client = await clientPromise;
  return client.db(databaseName);
}
