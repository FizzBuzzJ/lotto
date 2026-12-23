/*
 * 저장한 번호의 기기 간 동기화 (Firebase).
 *
 * - firebase-config.js에 설정이 없으면 아무 일도 하지 않는다. (Firebase 코드도 내려받지 않는다)
 * - Google 계정으로 로그인하면 번호를 Firestore의 users/{내 계정}/tickets/{회차-번호}에 둔다.
 * - 로그인한 동안에는 계정에 있는 목록이 기준이고, 이 기기의 localStorage는 그 사본이다.
 */
const SDK = "https://www.gstatic.com/firebasejs/13.5.1";
const LINK_KEY = "lotto645.sync.uid"; // 이 기기의 번호를 이미 올린 계정. 같은 계정이면 다시 올리지 않는다.

const config = window.FIREBASE_CONFIG;
const store = window.LottoStore;
const box = document.getElementById("sync-box");

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

/** 동기화 영역을 그린다. view: { title, detail, button: {label, onclick}, error } */
function render(view) {
  box.replaceChildren(
    el("div", { class: "card sync" },
      el("div", { class: "text" },
        el("strong", { text: view.title }),
        view.detail ? el("span", { class: "muted", text: view.detail }) : null),
      view.button ? el("button", { class: "btn", type: "button", onclick: view.button.onclick }, view.button.label) : null,
      view.error ? el("p", { class: "notice error", role: "alert", text: view.error }) : null));
}

const ERROR_TEXT = {
  "auth/popup-blocked": "브라우저가 로그인 창을 막았습니다. 팝업 차단을 풀고 다시 눌러 주세요.",
  "auth/unauthorized-domain": "이 주소가 Firebase의 승인된 도메인에 없습니다. Firebase 콘솔 → Authentication → 설정에서 추가해야 합니다.",
  "auth/operation-not-allowed": "Firebase 콘솔에서 Google 로그인이 켜져 있지 않습니다.",
  "auth/network-request-failed": "네트워크에 연결할 수 없습니다.",
  "permission-denied": "계정 저장소에 접근할 권한이 없습니다. Firestore 보안 규칙을 확인해 주세요.",
  "unavailable": "지금은 서버에 연결할 수 없습니다. 연결되면 자동으로 다시 맞춰집니다.",
};
const describeError = (error) => ERROR_TEXT[error && error.code] || `동기화 중 문제가 생겼습니다. (${(error && (error.code || error.message)) || "알 수 없는 오류"})`;

const ticketId = (item) => `${item.round}-${item.numbers.join("-")}`;
const toDoc = (item) => ({
  round: item.round,
  numbers: item.numbers,
  strategy: item.strategy || "",
  savedAt: item.savedAt || Date.now(),
});

async function start() {
  render({ title: "기기 간 동기화", detail: "준비 중..." });
  const [appSdk, authSdk, db] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = appSdk.initializeApp(config);
  const auth = authSdk.getAuth(app);

  // 오프라인에서 바꾼 내용도 브라우저에 남겨 두었다가, 연결되면 올리도록 한다.
  let firestore;
  try {
    firestore = db.initializeFirestore(app, {
      localCache: db.persistentLocalCache({ tabManager: db.persistentMultipleTabManager() }),
    });
  } catch (error) {
    firestore = db.getFirestore(app);
  }

  let stopWatching = () => {};
  let lastError = null;

  function showSignedOut() {
    store.setSyncState("signed-out");
    render({
      title: "기기 간 동기화",
      detail: "Google 계정으로 로그인하면 저장한 번호가 모든 기기에서 같이 보입니다.",
      error: lastError,
      button: {
        label: "Google로 로그인",
        async onclick() {
          lastError = null;
          try {
            await authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider());
          } catch (error) {
            if (error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request") return;
            lastError = describeError(error);
            showSignedOut();
          }
        },
      },
    });
  }

  function showSignedIn(user) {
    store.setSyncState("signed-in");
    render({
      title: user.email || user.displayName || "로그인됨",
      detail: "이 계정으로 동기화 중",
      error: lastError,
      button: {
        label: "로그아웃",
        async onclick() {
          // 번호는 이 기기에 그대로 남는다. 다시 로그인하면 계정의 목록과 합쳐진다.
          localStorage.removeItem(LINK_KEY);
          await authSdk.signOut(auth);
        },
      },
    });
  }

  authSdk.onAuthStateChanged(auth, (user) => {
    stopWatching();
    stopWatching = () => {};
    if (!user) {
      showSignedOut();
      return;
    }
    lastError = null;
    const tickets = db.collection(firestore, "users", user.uid, "tickets");
    const fail = (error) => {
      lastError = describeError(error);
      showSignedIn(user);
    };

    // 이 기기에서 이 계정에 처음 연결할 때: 기기에만 있던 번호를 계정에 올려 합친다.
    if (localStorage.getItem(LINK_KEY) !== user.uid) {
      const local = store.items();
      for (let i = 0; i < local.length; i += 400) {
        const batch = db.writeBatch(firestore);
        for (const item of local.slice(i, i + 400)) batch.set(db.doc(tickets, ticketId(item)), toDoc(item));
        batch.commit().catch(fail);
      }
      localStorage.setItem(LINK_KEY, user.uid);
    }

    // 계정의 목록이 바뀔 때마다(다른 기기 포함) 화면을 맞춘다.
    // 내용이 같아도 '서버 확인 완료'로 바뀌는 순간을 받기 위해 메타데이터 변화도 듣는다.
    const stopSnapshot = db.onSnapshot(tickets, { includeMetadataChanges: true }, (snapshot) => {
      // 서버 응답 전의 빈 캐시는 '번호 없음'이 아니라 '아직 모름'이므로 건너뛴다.
      if (snapshot.empty && snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) return;
      store.replaceAll(snapshot.docs.map((d) => d.data()));
    }, fail);

    // 이 기기에서 저장하거나 지우면 계정에도 반영한다.
    const stopStore = store.subscribe(({ added, removed }) => {
      for (const item of added) db.setDoc(db.doc(tickets, ticketId(item)), toDoc(item)).catch(fail);
      for (const item of removed) db.deleteDoc(db.doc(tickets, ticketId(item))).catch(fail);
    });

    stopWatching = () => {
      stopSnapshot();
      stopStore();
    };
    showSignedIn(user);
  });
}

if (config && store && box) {
  start().catch((error) => {
    store.setSyncState("off");
    render({ title: "기기 간 동기화를 시작하지 못했습니다", detail: "번호는 이 기기에만 저장됩니다.", error: describeError(error) });
  });
}
