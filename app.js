// app.js: shared logic for dashboard, add/edit, and expenses pages
import {
  db, auth, collection, addDoc, doc, updateDoc, deleteDoc, onSnapshot
} from "./firebase.js";
import {
  setDoc, getDoc, query, where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signInWithPopup, GoogleAuthProvider, signOut, sendPasswordResetEmail, updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

/* ---------- Constants ---------- */
const CATEGORIES = [
  { id: "food", label: "Food" },
  { id: "transport", label: "Transport" },
  { id: "load", label: "Load" },
  { id: "school", label: "School" },
  { id: "others", label: "Others" }
];

const WARN_AT = 80; // percent of allowance spent before the bar turns yellow

const expensesRef = collection(db, "expenses");

// The signed-in user. Every expense stores their uid, and each person has their
// own allowance document (settings/<uid>), so every tracker stays separate.
let user = null;
let authBusy = false; // true while a sign-in or sign-up is finishing on the login page
const myExpenses = () => query(expensesRef, where("uid", "==", user.uid));
const myAllowance = () => doc(db, "settings", user.uid);

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- Helpers ---------- */
const $ = (id) => document.getElementById(id);

const peso = (n) =>
  "\u20B1" + Number(n || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

// Compact version for chart labels (no decimals)
const pesoShort = (n) => "\u20B1" + Math.round(n).toLocaleString("en-PH");

const dateKey = (d) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD in local time
const todayStr = () => dateKey(new Date());
const monthKey = (d) => String(d).slice(0, 7);        // YYYY-MM

const formatDate = (d) =>
  d ? new Date(d + "T00:00:00").toLocaleDateString("en-PH", {
    month: "short", day: "numeric", year: "numeric"
  }) : "";

const sum = (list) => list.reduce((s, e) => s + Number(e.amount || 0), 0);

const catLabel = (id) => (CATEGORIES.find((c) => c.id === id) || { label: id }).label;

// Days left in the current month, counting today
function daysLeftInMonth() {
  const now = new Date();
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return lastDay - now.getDate() + 1;
}

// Escape text before putting it into innerHTML (prevents HTML injection)
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

// Smoothly count a number up or down to its new value
function animateNumber(el, to, format = peso) {
  const from = el._value || 0;
  el._value = to;
  cancelAnimationFrame(el._raf);
  if (reduceMotion || from === to) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const duration = 500;
  const tick = (now) => {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = format(from + (to - from) * eased);
    if (t < 1) el._raf = requestAnimationFrame(tick);
  };
  el._raf = requestAnimationFrame(tick);
}

function toast(message, isError = false) {
  let t = $("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    t.setAttribute("role", "status");
    document.body.appendChild(t);
  }
  t.className = "toast" + (isError ? " error" : "");
  t.textContent = message;
  void t.offsetWidth; // restart the transition
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), 3000);
}

function showError(err) {
  console.error(err);
  if (err && err.code === "permission-denied") {
    toast("Firestore blocked the request. Check your database rules.", true);
  } else {
    toast("Something went wrong: " + (err && err.message ? err.message : err), true);
  }
}

// Live list of expenses, newest first
function watchExpenses(callback) {
  return onSnapshot(
    myExpenses(),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort(
        (a, b) =>
          String(b.date || "").localeCompare(String(a.date || "")) ||
          (b.createdAt || 0) - (a.createdAt || 0)
      );
      callback(list);
    },
    showError
  );
}

function rowHTML(e, withActions) {
  return `
    <li class="row cat-${esc(e.category)}">
      <span class="dot"></span>
      <div class="row-main">
        <strong>${esc(e.description)}</strong>
        <small>${formatDate(e.date)}</small>
      </div>
      <span class="tag">${esc(catLabel(e.category))}</span>
      <span class="row-amount">${peso(e.amount)}</span>
      ${withActions ? `
      <div class="row-actions">
        <a class="icon-btn" href="add.html?id=${encodeURIComponent(e.id)}">Edit</a>
        <button class="icon-btn danger" type="button" data-del="${esc(e.id)}">Delete</button>
      </div>` : ""}
    </li>`;
}

/* ---------- Dashboard ---------- */
function initDashboard() {
  let expenses = [];
  let allowance = 0;
  const loaded = { expenses: false, allowance: false };
  let weekDrawn = false;

  const monthName = new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" });

  /* 1. Budget warning bar: green, yellow at 80%, red when over */
  function renderHero(total) {
    const bar = $("allowanceBar");
    const status = $("status");

    if (allowance > 0) {
      const left = allowance - total;
      const pct = (total / allowance) * 100;
      const state = total > allowance ? "over" : pct >= WARN_AT ? "warn" : "ok";

      $("heroLabel").textContent =
        left >= 0 ? "Left to spend in " + monthName : "Over your allowance in " + monthName;
      animateNumber($("heroAmount"), Math.abs(left));
      $("heroNote").textContent = peso(total) + " spent of " + peso(allowance);

      bar.style.width = Math.min(pct, 100) + "%";
      bar.className = "bar-fill" + (state === "ok" ? "" : " " + state);
      $("barTrack").setAttribute("aria-valuenow", Math.round(Math.min(pct, 100)));

      status.hidden = false;
      status.className = "status " + state;
      status.textContent =
        state === "over" ? "Over budget by " + peso(total - allowance)
        : state === "warn" ? "Heads up: " + Math.round(pct) + "% used"
        : "On track: " + Math.round(pct) + "% used";
    } else {
      $("heroLabel").textContent = "Spent in " + monthName;
      animateNumber($("heroAmount"), total);
      $("heroNote").textContent = "Set a monthly allowance below to see how much you have left.";
      bar.style.width = "0%";
      bar.className = "bar-fill";
      $("barTrack").setAttribute("aria-valuenow", 0);
      status.hidden = true;
    }
  }

  /* 2. Daily budget suggestion: money left / days left in the month */
  function renderDaily(total) {
    const amount = $("dailyAmount");
    const unit = $("dailyUnit");
    const note = $("dailyNote");
    const days = daysLeftInMonth();

    if (!(allowance > 0)) {
      amount.textContent = "\u2014";
      unit.hidden = true;
      note.textContent = "Set a monthly allowance to get a daily budget.";
      return;
    }

    unit.hidden = false;
    const left = allowance - total;
    if (left <= 0) {
      animateNumber(amount, 0);
      note.textContent = "You have used your whole allowance for " + monthName + ".";
      return;
    }
    animateNumber(amount, left / days);
    note.textContent =
      peso(left) + " left across " + days + (days === 1 ? " day" : " days") + ", counting today.";
  }

  /* 3. Weekly chart: last 7 days, plain CSS bars */
  function renderWeek() {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push({
        key: dateKey(d),
        label: i === 0 ? "Today" : d.toLocaleDateString("en-US", { weekday: "short" }),
        full: d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }),
        amt: 0,
        today: i === 0
      });
    }
    expenses.forEach((e) => {
      const day = days.find((d) => d.key === e.date);
      if (day) day.amt += Number(e.amount || 0);
    });

    const max = Math.max(...days.map((d) => d.amt), 1);
    const weekTotal = days.reduce((s, d) => s + d.amt, 0);
    $("weekTotal").textContent = peso(weekTotal);
    $("weekAvg").textContent = peso(weekTotal / 7);

    const animate = !weekDrawn && !reduceMotion; // grow the bars only the first time
    weekDrawn = true;

    $("weekChart").innerHTML = days.map((d, i) => {
      const h = d.amt > 0 ? Math.max((d.amt / max) * 100, 4) : 0;
      const label = esc(d.full) + ": " + peso(d.amt);
      return `
        <div class="wk-col${d.today ? " today" : ""}" tabindex="0" role="img" aria-label="${label}" title="${label}">
          <span class="wk-val">${d.amt > 0 ? pesoShort(d.amt) : ""}</span>
          <div class="wk-track">
            <div class="wk-bar${d.amt === 0 ? " zero" : ""}${animate ? " grow" : ""}" style="height:${h}%;--i:${i}"></div>
          </div>
          <span class="wk-day">${d.label}</span>
        </div>`;
    }).join("");
  }

  function renderBreakdown(monthList, total) {
    if (total === 0) {
      $("breakdown").innerHTML = '<p class="empty">No spending recorded this month.</p>';
      return;
    }
    $("breakdown").innerHTML = CATEGORIES.map((c) => {
      const amt = sum(monthList.filter((e) => e.category === c.id));
      const width = ((amt / total) * 100).toFixed(1);
      return `
        <div class="brk-row cat-${c.id}">
          <span>${c.label}</span>
          <div class="brk-track"><div class="brk-fill" style="width:${width}%"></div></div>
          <span class="brk-amt">${peso(amt)}</span>
        </div>`;
    }).join("");
  }

  function renderRecent() {
    const recent = expenses.slice(0, 5);
    $("recent").innerHTML = recent.length
      ? recent.map((e) => rowHTML(e, false)).join("")
      : '<li class="empty">No expenses yet. <a href="add.html">Add your first one</a>.</li>';
  }

  function render() {
    if (!loaded.expenses || !loaded.allowance) return; // wait for both, avoids a flash of wrong numbers
    const thisMonth = monthKey(todayStr());
    const monthList = expenses.filter((e) => monthKey(e.date || "") === thisMonth);
    const total = sum(monthList);

    renderHero(total);
    renderDaily(total);
    renderWeek();
    renderBreakdown(monthList, total);
    renderRecent();
  }

  watchExpenses((list) => { expenses = list; loaded.expenses = true; render(); });

  onSnapshot(
    myAllowance(),
    (snap) => {
      allowance = snap.exists() ? Number(snap.data().amount) || 0 : 0;
      loaded.allowance = true;
      const input = $("allowanceInput");
      if (document.activeElement !== input) input.value = allowance || "";
      render();
    },
    showError
  );

  $("allowanceForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const amount = parseFloat($("allowanceInput").value);
    if (isNaN(amount) || amount < 0) {
      toast("Enter an allowance of 0 or more.", true);
      return;
    }
    try {
      await setDoc(myAllowance(), { amount, uid: user.uid });
      toast("Allowance saved");
    } catch (err) {
      showError(err);
    }
  });
}

/* ---------- Add / Edit ---------- */
async function initAdd() {
  const form = $("expenseForm");
  const id = new URLSearchParams(location.search).get("id");

  $("categoryChips").innerHTML = CATEGORIES.map((c, i) => `
    <label class="chip cat-${c.id}">
      <input type="radio" name="category" value="${c.id}" ${i === 0 ? "required" : ""}>
      <span>${c.label}</span>
    </label>`).join("");

  // Quick amounts: tap to fill the amount field
  $("quickAmounts").innerHTML = [20, 50, 100, 200, 500].map((n) =>
    `<button type="button" class="pill" data-amt="${n}">\u20B1${n}</button>`
  ).join("");
  $("quickAmounts").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-amt]");
    if (!btn) return;
    $("amount").value = btn.dataset.amt;
    $("amount").focus();
  });

  // Quick dates: Today / Yesterday
  $("quickDates").innerHTML =
    '<button type="button" class="pill" data-ago="0">Today</button>' +
    '<button type="button" class="pill" data-ago="1">Yesterday</button>';
  $("quickDates").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-ago]");
    if (!btn) return;
    const d = new Date();
    d.setDate(d.getDate() - Number(btn.dataset.ago));
    $("date").value = dateKey(d);
  });

  $("date").value = todayStr();

  if (id) {
    $("formTitle").textContent = "Edit expense";
    $("formSub").textContent = "Update the details and save your changes.";
    $("saveBtn").textContent = "Save changes";
    try {
      const snap = await getDoc(doc(db, "expenses", id));
      if (!snap.exists()) {
        toast("That expense no longer exists.", true);
        return;
      }
      const e = snap.data();
      $("description").value = e.description || "";
      $("amount").value = e.amount;
      $("date").value = e.date || todayStr();
      const radio = form.querySelector(`input[name="category"][value="${e.category}"]`);
      if (radio) radio.checked = true;
    } catch (err) {
      showError(err);
    }
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const amount = parseFloat($("amount").value);
    const checked = form.querySelector('input[name="category"]:checked');
    if (isNaN(amount) || amount <= 0) {
      toast("Enter an amount greater than 0.", true);
      return;
    }
    if (!checked) {
      toast("Pick a category.", true);
      return;
    }

    const data = {
      description: $("description").value.trim(),
      amount,
      category: checked.value,
      date: $("date").value
    };

    const btn = $("saveBtn");
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Saving...";
    try {
      if (id) {
        await updateDoc(doc(db, "expenses", id), data);
      } else {
        await addDoc(expensesRef, { ...data, uid: user.uid, createdAt: Date.now() });
      }
      location.href = "expenses.html";
    } catch (err) {
      btn.disabled = false;
      btn.textContent = label;
      showError(err);
    }
  });
}

/* ---------- Expenses list ---------- */
function initExpenses() {
  let expenses = [];
  let filter = "all";
  let query = "";
  let pendingId = null;

  const dialog = $("confirmDialog");

  const filters = [{ id: "all", label: "All" }, ...CATEGORIES];
  $("filters").innerHTML = filters.map((f) =>
    `<button type="button" class="pill ${f.id === "all" ? "active" : ""}" data-filter="${f.id}">${f.label}</button>`
  ).join("");

  function render() {
    const q = query.trim().toLowerCase();
    const shown = expenses.filter((e) =>
      (filter === "all" || e.category === filter) &&
      (!q || String(e.description || "").toLowerCase().includes(q))
    );

    $("count").textContent = shown.length + (shown.length === 1 ? " expense" : " expenses");
    animateNumber($("total"), sum(shown));

    if (shown.length) {
      $("list").innerHTML = shown.map((e) => rowHTML(e, true)).join("");
    } else {
      $("list").innerHTML = expenses.length
        ? '<li class="empty">No expenses match your search or filter.</li>'
        : '<li class="empty">No expenses yet. <a href="add.html">Add your first one</a>.</li>';
    }
  }

  $("search").addEventListener("input", (ev) => {
    query = ev.target.value;
    render();
  });

  $("filters").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-filter]");
    if (!btn) return;
    filter = btn.dataset.filter;
    document.querySelectorAll("#filters .pill").forEach((b) =>
      b.classList.toggle("active", b === btn)
    );
    render();
  });

  // Delete: open a confirm dialog instead of the browser's plain confirm()
  $("list").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-del]");
    if (!btn) return;
    pendingId = btn.dataset.del;
    const name = btn.closest(".row").querySelector("strong").textContent;
    $("confirmText").textContent = "Delete \u201C" + name + "\u201D? You can\u2019t undo this.";
    dialog.showModal();
  });

  dialog.addEventListener("click", (ev) => {
    if (ev.target === dialog) dialog.close(); // click on the backdrop closes it
  });

  $("confirmDelete").addEventListener("click", async () => {
    const id = pendingId;
    pendingId = null;
    dialog.close();
    if (!id) return;
    try {
      await deleteDoc(doc(db, "expenses", id));
      toast("Expense deleted");
    } catch (err) {
      showError(err);
    }
  });

  watchExpenses((list) => { expenses = list; render(); });
}

/* ---------- Sign in / Sign up page ---------- */
function authMessage(err) {
  const messages = {
    "auth/invalid-credential": "That email or password is not right.",
    "auth/wrong-password": "That email or password is not right.",
    "auth/user-not-found": "That email or password is not right.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/missing-email": "Enter your email address.",
    "auth/missing-password": "Enter your password.",
    "auth/email-already-in-use": "That email already has an account. Try signing in instead.",
    "auth/weak-password": "Use a password with at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
    "auth/network-request-failed": "Can't reach Firebase. Check your internet connection.",
    "auth/operation-not-allowed": "This sign-in method isn't turned on in Firebase yet.",
    "auth/unauthorized-domain": "This website's address isn't authorized in Firebase Authentication yet.",
    "auth/popup-blocked": "Your browser blocked the Google pop-up. Allow pop-ups and try again."
  };
  return messages[err && err.code] || "Something went wrong. Please try again.";
}

function initLogin() {
  let mode = "signin"; // "signin" or "signup"
  const msgBox = $("authMsg");

  function setMessage(text, ok = false) {
    msgBox.textContent = text;
    msgBox.hidden = !text;
    msgBox.className = "form-msg " + (ok ? "ok" : "error");
  }

  function setMode(next) {
    mode = next;
    const signup = next === "signup";
    $("authTitle").textContent = signup ? "Create your account" : "Welcome back";
    $("authSub").textContent = signup
      ? "Your own private tracker, separate from everyone else's."
      : "Sign in to see your expenses.";
    $("nameField").hidden = !signup;
    $("name").required = signup;
    $("password").autocomplete = signup ? "new-password" : "current-password";
    $("authSubmit").textContent = signup ? "Create account" : "Sign in";
    $("forgot").hidden = signup;
    document.querySelectorAll("#authTabs .pill").forEach((b) =>
      b.classList.toggle("active", b.dataset.mode === next)
    );
    setMessage("");
  }

  $("authTabs").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-mode]");
    if (btn) setMode(btn.dataset.mode);
  });

  $("authForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    setMessage("");
    const email = $("email").value.trim();
    const password = $("password").value;
    const btn = $("authSubmit");
    const label = btn.textContent;

    btn.disabled = true;
    btn.textContent = mode === "signup" ? "Creating account..." : "Signing in...";
    authBusy = true;
    try {
      if (mode === "signup") {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        const name = $("name").value.trim();
        if (name) await updateProfile(cred.user, { displayName: name });
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      location.replace("index.html");
    } catch (err) {
      authBusy = false;
      btn.disabled = false;
      btn.textContent = label;
      setMessage(authMessage(err));
    }
  });

  $("googleBtn").addEventListener("click", async () => {
    setMessage("");
    authBusy = true;
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
      location.replace("index.html");
    } catch (err) {
      authBusy = false;
      if (err.code !== "auth/popup-closed-by-user" && err.code !== "auth/cancelled-popup-request") {
        setMessage(authMessage(err));
      }
    }
  });

  $("forgot").addEventListener("click", async () => {
    const email = $("email").value.trim();
    if (!email) {
      setMessage("Type your email above first, then tap Forgot password.");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      setMessage("If an account exists for that email, a reset link is on its way.", true);
    } catch (err) {
      setMessage(authMessage(err));
    }
  });

  setMode("signin");
}

/* ---------- Signed-in user box (top bar) ---------- */
function setupUserBox(u) {
  const box = $("userBox");
  if (!box) return;
  $("userName").textContent = u.displayName || u.email || "Account";
  box.hidden = false;
  $("signOutBtn").addEventListener("click", async () => {
    try {
      await signOut(auth); // the auth listener below sends you back to the login page
    } catch (err) {
      showError(err);
    }
  });
}

/* ---------- Auth gate: only signed-in users reach the tracker ---------- */
const page = document.body.dataset.page;
let started = false;

onAuthStateChanged(auth, (u) => {
  if (page === "login") {
    if (u && !authBusy) {
      location.replace("index.html");
      return;
    }
    document.body.dataset.auth = "ready";
    if (!started) {
      started = true;
      initLogin();
    }
    return;
  }

  if (!u) {
    location.replace("login.html");
    return;
  }

  user = u;
  document.body.dataset.auth = "ready";
  if (started) return;
  started = true;
  setupUserBox(u);

  if (page === "dashboard") initDashboard();
  else if (page === "add") initAdd();
  else if (page === "expenses") initExpenses();
});
