import { initializeApp, cert, getApps, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

/**
 * Firebase is used STRICTLY for identity verification.
 * No application data (workspaces, submissions, files) is ever stored here —
 * that all lives in Supabase Postgres. This file's only job is to verify
 * ID tokens sent by Workspace Owners and hand back a Firebase UID.
 */

let app: App;

function getFirebaseApp(): App {
  if (getApps().length === 0) {
    app = initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        // Private keys stored in env vars often have literal "\n" — restore real newlines.
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
      }),
    });
  } else {
    app = getApps()[0]!;
  }
  return app;
}

export async function verifyFirebaseToken(idToken: string) {
  const auth = getAuth(getFirebaseApp());
  // Throws if invalid/expired — caller (auth middleware) converts to 401.
  return auth.verifyIdToken(idToken, /* checkRevoked */ true);
}

/**
 * Generates a one-time password-reset link for an existing account.
 * Throws (e.g. auth/user-not-found) when no account exists — the caller
 * must swallow that and answer generically so the endpoint never reveals
 * which emails have accounts. The link is a secret: send it only to the
 * account's own email, never log it, never return it in a response.
 * No continue URL is set, so the link opens Firebase's hosted reset page,
 * which needs no extra authorized-domain setup.
 */
export async function generatePasswordResetLink(email: string): Promise<string> {
  const auth = getAuth(getFirebaseApp());
  return auth.generatePasswordResetLink(email);
}

/** Monitor user management (Firebase Admin). Never returns password data. */
export async function getFirebaseUser(uid: string) {
  const u = await getAuth(getFirebaseApp()).getUser(uid);
  return {
    disabled: u.disabled,
    emailVerified: u.emailVerified,
    lastSignInAt: u.metadata.lastSignInTime ?? null,
    createdAt: u.metadata.creationTime ?? null,
    providers: u.providerData.map((p) => p.providerId),
  };
}
export async function setFirebaseUserDisabled(uid: string, disabled: boolean) {
  const auth = getAuth(getFirebaseApp());
  await auth.updateUser(uid, { disabled });
  if (disabled) await auth.revokeRefreshTokens(uid).catch(() => undefined);
}
export async function setFirebaseEmailVerified(uid: string) {
  await getAuth(getFirebaseApp()).updateUser(uid, { emailVerified: true });
}
export async function deleteFirebaseUser(uid: string) {
  await getAuth(getFirebaseApp()).deleteUser(uid);
}
