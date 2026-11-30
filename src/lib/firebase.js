import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getFunctions, connectFunctionsEmulator, httpsCallable } from "firebase/functions";

// Las credenciales se cargan de forma segura desde tu archivo .env
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

// Inicializar la aplicación de Firebase
const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app);

// Conectar a Firebase Local Emulator Suite en desarrollo
if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
  //connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  //connectFirestoreEmulator(db, "127.0.0.1", 8080);
  //connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}

// Referencia al Procedimiento Almacenado en Cloud Functions
export const responderAsesoriaSP = httpsCallable(functions, "responderAsesoriaSP");