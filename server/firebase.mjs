import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";

export function services(env) {
  const projectId = env.FIREBASE_PROJECT_ID;
  const databaseURL =
    env.FIREBASE_DATABASE_URL ||
    (projectId === "smartaishop-2ffc9" &&
      "https://smartaishop-2ffc9-default-rtdb.asia-southeast1.firebasedatabase.app");
  if (!projectId || !databaseURL) throw new Error("Firebase configuration missing");
  const app =
    getApps().find((a) => a.name === "ganvo") ??
    initializeApp(
      {
        projectId,
        databaseURL,
        credential: cert({
          projectId,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
        }),
      },
      "ganvo",
    );
  return { app, auth: getAuth(app), db: getDatabase(app) };
}

export function validUid(uid) {
  return typeof uid === "string" && uid.length > 0 && uid.length <= 128 && !/[.#$\[\]/\x00-\x1f\x7f]/.test(uid);
}
