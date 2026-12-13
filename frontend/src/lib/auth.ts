import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  sendEmailVerification,
  signOut,
  updateProfile,
} from "firebase/auth";
import { auth, googleProvider } from "./firebase.js";
import { api } from "./api.js";

export async function registerWithEmail(fullName: string, email: string, password: string) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName: fullName });
  await sendEmailVerification(cred.user);
  return cred.user;
}

export async function loginWithEmail(email: string, password: string) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function loginWithGoogle() {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

/**
 * Password reset goes through our backend, not Firebase's own email:
 * the backend generates the link with the Firebase Admin SDK and sends
 * it via Resend in the Submitiv email design. The backend always
 * answers generically, so this never reveals whether an account exists.
 */
export async function requestPasswordReset(email: string) {
  await api.post("/auth/forgot-password", { email });
}

export async function logout() {
  await signOut(auth);
}
