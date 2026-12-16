# JIDOSA2-CARDS
Large-scale Flashcard App

산업안전지도사 2차(건설안전) 개인 공부용 암기 카드 웹앱(PWA)입니다. 폰과 탭의 크롬에서 홈 화면에 설치해 쓰고, 기록은 본인 Firebase(Firestore)에 저장해 기기끼리 이어집니다. 공부하는 동안 Claude를 부르지 않습니다.

- 앱 주소: GitHub Pages(이 저장소의 `docs/` 폴더)
- 문항 데이터는 이 저장소에 없습니다. 앱의 설정 화면에서 basic.json을 한 번 불러오면 본인 Firestore에 장마다 나뉘어 저장되고, 다른 기기에도 저절로 들어갑니다.
- `src/config.js`의 Firebase 설정값은 비밀번호가 아니라 앱을 찾는 공개 값입니다. 데이터는 로그인과 Firestore 보안 규칙(`firestore.rules`, 본인 uid만 읽고 쓰기)으로 지킵니다.
- AI 채점은 선택 기능입니다. 본인 Gemini API 키를 앱 설정에 넣을 때만 켜지고, 키는 본인 Firestore 설정 문서에만 저장됩니다(코드·백업 파일에는 넣지 않음).

## 폴더
- `src/` 앱 원본(오늘·카드·골라 보기·설정 화면, 고른 시간과 일정 규칙은 `src/core.js`, 손글씨 판은 `src/ink.js`)
- `docs/` 배포본. GitHub Pages가 여기서 엽니다. `npm run build`로 만듭니다.
- `tools/build.mjs` 빌드(esbuild로 묶고 서비스 워커에 판 번호를 넣음)
- `test/` 자동 시험. `core.test.mjs`(고른 시간·일정 규칙), `e2e.mjs`(가상 기기 두 대로 통과 기준 전체)
- `firestore.rules` Firestore 보안 규칙(본인만, 같은 문서는 저장 시각이 늦은 쪽만 남김)

## 만들기와 시험
```
npm install
npm run build
npm test                 # 고른 시간·일정 규칙. test/out/basic.json 이 필요함(저장소에 넣지 않음)
npx firebase emulators:start --only auth,firestore --project demo-jidosa2   # 다른 창에서
npm run e2e              # 가상 기기 두 대, 오프라인, 270문항 전부, 폭 3가지, 백업·복원, 시험 시계
```
에뮬레이터 주소(localhost·127.0.0.1)에서 열면 앱이 Firebase 흉내 서버에 붙습니다.

바뀐 내용은 [CHANGELOG.md](CHANGELOG.md)에 적습니다.
