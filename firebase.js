// firebase.js
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, collection, addDoc, getDocs,
  doc, updateDoc, deleteDoc, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const firebaseConfig = {
  // paste YOUR values from the Firebase console here
  apiKey: "AIzaSyB82f06c6NI09A-Kpt9SAd6nGRTmBJt0NE",
  authDomain: "expense-allowance-tracke-43526.firebaseapp.com",
  projectId: "expense-allowance-tracke-43526",
  storageBucket: "expense-allowance-tracke-43526.firebasestorage.app",
  messagingSenderId: "1096254339120",
  appId: "1:1096254339120:web:21ed4566b2a67d878115f5"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
export { collection, addDoc, getDocs, doc, updateDoc, deleteDoc, onSnapshot };
