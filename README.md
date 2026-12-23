# 로또 6/45 분석·번호 생성 도구

동행복권 당첨 결과를 받아 통계를 내고, 여러 전략으로 번호를 만들고, 그 전략이 과거에 실제로 통했는지 검증합니다.
Python 3.10 이상이면 추가 설치 없이 동작합니다.

## 먼저 알아둘 것

로또 추첨은 매 회차가 독립적인 무작위라서 **어떤 방법으로도 당첨 확률은 높아지지 않습니다.** 1등 확률은 어떤 조합이든 1/8,145,060입니다. `stats`의 균등성 검정과 `backtest` 결과가 이를 데이터로 보여 줍니다.

바꿀 수 있는 것은 **당첨됐을 때 받는 금액**뿐입니다. 1~3등 당첨금은 당첨자끼리 나눠 갖기 때문에, 남들이 덜 고르는 조합일수록 같은 확률로 더 큰 금액을 기대할 수 있습니다. 기본 전략 `unpopular`가 이 원리를 씁니다.

## 사용법

```powershell
python -m lotto update        # 최신 당첨 결과 받기 + 웹앱 데이터 갱신 (매주 추첨 후 실행)
python -m lotto pick          # 번호 5게임 생성 (기본 전략: unpopular)
python -m lotto pick -s all -n 3   # 모든 전략으로 3게임씩
python -m lotto pick -s unpopular+exclude_last   # 여러 전략을 함께 적용
python -m lotto stats         # 출현 빈도, 홀짝·합계 분포, 균등성 검정
python -m lotto popularity    # 사람들이 많이 고르는 번호 추정과 검증
python -m lotto backtest      # 전략별 과거 성적을 무작위와 비교
```

각 명령의 옵션은 `python -m lotto <명령> -h`로 볼 수 있습니다.

## 웹앱

`web/` 폴더가 브라우저에서 쓰는 화면입니다. 회차별 당첨번호 조회, 번호 뽑기, 휠링, 구매한 번호 직접 입력, 저장한 번호 자동 채점, 통계, 전략 검증을 볼 수 있고 PC와 폰 화면에 모두 맞춰집니다.

- **주소**: <https://fizzbuzzj.github.io/lotto/> (GitHub Pages). `main`에 푸시하면 `.github/workflows/deploy.yml`이 `web/`을 배포합니다.
- **PC에서 바로 열기**: `web/index.html`을 더블클릭해도 됩니다. 이 방식에서는 기기 간 동기화가 동작하지 않습니다.
- **데이터 갱신**: 같은 워크플로가 매주 토요일 21:30과 일요일 09:00(한국 시간)에 `python -m lotto update`를 실행해 새 회차를 커밋하고 다시 배포합니다. PC에서 코드를 고치기 전에 `git pull`로 그 커밋을 먼저 받으세요. `web/data.js`에 당첨 결과와 인기도 추정, 백테스트 결과가 들어 있습니다.
- **저장한 번호**: 기본은 브라우저(localStorage)에만 보관됩니다. **내 번호** 탭에서 Google 계정으로 로그인하면 계정에 저장되어 모든 기기에서 같이 보입니다.

### 기기 간 동기화 (Firebase)

로그인한 동안에는 계정에 있는 목록이 기준이고, 각 기기의 저장분은 그 사본입니다. 처음 로그인할 때 그 기기에만 있던 번호가 계정으로 올라가 합쳐집니다. 로그아웃해도 번호는 그 기기에 남습니다.

| 파일 | 역할 |
| --- | --- |
| `web/firebase-config.js` | 연결할 Firebase 프로젝트. `null`로 두면 동기화가 꺼짐 |
| `web/sync.js` | 로그인과 Firestore 동기화. 번호는 `users/{계정}/tickets/{회차-번호}`에 저장 |
| `firestore.rules` | 본인 계정의 번호만 읽고 쓰게 하는 보안 규칙 |

`firebase-config.js`의 값은 프로젝트를 가리키는 식별값이라 공개 저장소에 있어도 됩니다. 접근을 막는 것은 `firestore.rules`입니다. 이 파일은 자동으로 적용되지 않으므로, 고치면 Firebase 콘솔 → Firestore Database → 규칙에 붙여 넣고 게시해야 합니다.

다른 주소에서 웹앱을 쓰려면 Firebase 콘솔 → Authentication → 설정 → 승인된 도메인에 그 주소를 추가해야 로그인이 됩니다.

**휠링**은 번호를 7~12개 골라 두고, 그중 몇 개가 당첨번호이면 정해진 등수가 반드시 한 게임은 나오도록 조합을 짜는 기능입니다(웹앱에만 있음). 당첨 확률은 산 게임 수만큼만 늘어나며, 가장 적은 게임 수를 찾는 계산은 아닙니다.

번호 생성 규칙은 `lotto/strategies.py`(Python)와 `web/app.js`(브라우저) 양쪽에 있습니다. 전략을 고치면 두 곳을 함께 고쳐야 합니다.

## 전략

| 이름 | 방식 |
| --- | --- |
| `random` | 완전 무작위. 비교 기준 |
| `hot` | 최근 50회차에 많이 나온 번호에 가중치 |
| `cold` | 오래 안 나온 번호에 가중치 |
| `exclude_last` | 바로 전 회차 당첨번호 6개를 빼고 뽑음 |
| `balanced` | 홀짝 2:4~4:2, 합계 가운데 80% 구간, 연속 2개 이하, 한 구간 3개 이하인 조합만 |
| `unpopular` | 당첨자 수 데이터로 추정한 비인기 번호 위주 + 흔한 패턴(생일 번호만, 연속, 용지상 일직선) 회피 |

전략은 `+`로 이어 함께 적용할 수 있습니다(웹앱에서는 여러 개 선택). 번호 가중치는 서로 곱하고, 걸러내는 조건은 모두 만족해야 하며, `unpopular`는 그렇게 만든 후보 중에서 고릅니다. `random`은 조건이 없다는 뜻이라 다른 전략과 섞어도 달라지는 것이 없습니다.

`exclude_last`를 포함해 어떤 전략과 조합도 당첨 확률을 바꾸지 못합니다. 직전 회차 번호가 다음 회차에 하나 이상 다시 나온 비율은 61%로, 무작위일 때의 60%와 같은 수준입니다.

## 구조

| 파일 | 역할 |
| --- | --- |
| `lotto/data.py` | 당첨 결과 수집, `data/draws.csv` 저장·읽기 |
| `lotto/stats.py` | 빈도·미출현 기간·분포 통계, 균등성 검정 |
| `lotto/popularity.py` | 3등 당첨자 수로 번호별 인기도 추정, 사전 예측 방식 검증 |
| `lotto/strategies.py` | 번호 생성 전략. `Strategy`를 상속해 `make_strategies()`에 등록하면 추가됨 |
| `lotto/backtest.py` | 전략을 과거 회차에 적용해 채점 |
| `lotto/cli.py` | 명령줄 인터페이스 |
| `lotto/export.py` | 웹앱용 데이터 `web/data.js` 생성 |
| `web/` | 웹앱 (`index.html`, `style.css`, `app.js`, `sync.js`, `firebase-config.js`, 생성되는 `data.js`) |
| `firestore.rules` | 동기화 저장소의 보안 규칙 |
| `.github/workflows/deploy.yml` | 매주 당첨 결과 갱신과 GitHub Pages 배포 |
