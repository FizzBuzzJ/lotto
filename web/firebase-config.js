// Firebase 프로젝트 설정. null이면 동기화 기능이 꺼지고, 번호는 각 기기에만 저장된다.
// Firebase 콘솔 → 프로젝트 설정 → 내 앱 → 웹 앱의 firebaseConfig 값을 그대로 넣는다.
// 이 값들은 비밀번호가 아니라 '어느 프로젝트인지' 알려 주는 주소 같은 것이라 공개되어도 된다.
// 실제 접근 통제는 firestore.rules(본인 계정만 읽고 쓰기)가 맡는다.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCeTLQItr6g0k65TwYO96wsr9BpLhX0Vg0",
  authDomain: "lotto-c4096.firebaseapp.com",
  projectId: "lotto-c4096",
  storageBucket: "lotto-c4096.firebasestorage.app",
  messagingSenderId: "688300424389",
  appId: "1:688300424389:web:317e5e447f399c573084ac",
};
