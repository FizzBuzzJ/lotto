# 로또 6/45 분석 도구와 웹앱

구조와 사용법은 README.md 참고. 응답과 코드 주석은 한국어, 식별자는 영어.

## 전제
- 당첨 확률은 어떤 방법으로도 못 높인다. 이 도구의 목적은 당첨 시 나눠 갖는 인원을 줄이는 것뿐이며, 화면과 문서에서 "확률을 높인다"고 쓰지 않는다.

## 명령
- `python -m lotto update` - 새 회차 수집 + `web/data.js` 재생성 (요청당 약 3초)
- `python -m lotto export` - 수집 없이 `web/data.js`만 재생성
- `node --check web/app.js` - JS 문법 검사 (테스트 스위트 없음)
- 미리보기 서버 `lotto-web` (`.claude/launch.json`, 포트 8765)

## 환경
- Python 표준 라이브러리만 사용. 의존성 추가 금지 (CI도 설치 단계 없음)
- 이 PC에는 `gh` CLI가 없다. Actions 상태는 공개 API로 확인: `https://api.github.com/repos/FizzBuzzJ/lotto/actions/runs?per_page=1`
- `git push`가 출력 없이 멈추면 GitHub 로그인 창을 기다리는 것. 백그라운드로 실행하고 사용자에게 로그인을 요청한다.
- 커밋은 이 저장소의 local `user.name`/`user.email`(GitHub noreply)을 쓴다. 전역 git 설정은 건드리지 않는다.

## 배포
- `main`에 푸시하면 Actions가 `web/`을 GitHub Pages(https://fizzbuzzj.github.io/lotto/)에 배포한다. 약 1분.
- 제목 옆 버전(`v연.월.일.시분`)은 배포 때 Actions가 마지막 커밋 시각(KST)으로 `web/version.js`를 덮어써서 만든다. 저장소의 `version.js`는 빈 값으로 둔다.
- CI가 매주 토 21:30, 일 09:00(KST)에 데이터 커밋을 푸시한다. 작업 전 `git pull --ff-only`.
- 저장소는 공개 상태여야 한다 (비공개면 Pages와 무료 Actions가 안 된다).

## 코드 규칙
- 번호 생성 규칙은 `lotto/strategies.py`와 `web/app.js` 두 곳에 있다. 한쪽을 고치면 다른 쪽도 고친다.
- `web/data.js`와 `data/draws.csv`는 생성 파일이다. 직접 고치지 않고, 줄바꿈은 LF로 쓴다.
- `web/app.js`의 DOM은 `h()`/`mount()`로 만든다. `replaceChildren`에 배열을 직접 넘기지 않는다.
- 차트는 직접 만든 SVG이고 색은 `style.css`의 역할 변수(`--series` 등)를 쓴다. 밝은/어두운 테마 둘 다 확인한다.
- 화면을 고치면 375px 폭에서 가로 넘침이 없는지 확인한다.

## 동행복권 API
- 예전 `common.do?method=getLottoNumber`는 없어졌다. `lt645/selectPstLt645InfoNew.do`를 쓰며 `X-Requested-With`, `Referer` 헤더가 필요하다 (`lotto/data.py` 참고).

## Firebase 동기화
- `web/firebase-config.js`의 값은 공개 식별값이라 커밋해도 된다. 접근 통제는 `firestore.rules`가 맡는다.
- `firestore.rules`는 자동 적용되지 않는다. 고치면 사용자가 Firebase 콘솔에 붙여 넣어 게시해야 한다.
- 로그인과 실제 동기화는 사용자가 직접 시험해야 한다 (Claude가 Google 로그인을 대신할 수 없음).
- 무료 요금제(Spark)를 유지한다. Blaze로 올리면 과금이 시작된다.
