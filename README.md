# 메타버스 한의원

로빈(KMCA 학회 서비스) 앱스토어에 올릴 3D 웹 앱이에요.
따뜻한 햇볕이 드는 마당이 있는 한옥 한의원을 플레이어가 걸어 다니며 둘러봐요.

- 미리보기: https://ahwa-lab.github.io/metaverse-clinic/ (`sh tools/publish.sh` 로 올리면 1~2분 뒤 반영돼요)
- 현재 단계: 1단계 맵 (상호작용 없음)

## 폴더

| 경로 | 내용 |
| --- | --- |
| `app/` | 로빈에 넘길 최종 파일 `index.html` · `app.js` · `app.css` (바깥 라이브러리 없이 WebGL 로 직접 그려요) |
| `preview/kit/1/` | 미리보기 전용 가짜 로빈 꾸밈 파일 (로빈 안에서는 진짜 `/kit/1/` 파일이 불려요) |
| `tools/check.sh` | 로빈 규칙 검사 (금지 함수 · 낱말, 바깥 주소, 인라인 스크립트, 직접 적은 색 등) |
| `tools/publish.sh` | 규칙 검사 → main 푸시 → 미리보기 묶음을 `gh-pages` 브랜치로 올리기 |

## 맵 구성

- 안채(북쪽): 진료실 · 대청(접수 · 대기) · 치료실
- 서쪽 채: 탕전실 (화덕과 약탕기, 약재 선반)
- 마당: 디딤돌 길, 감나무, 평상, 장독대, 석등, 화단, 담장과 대문
- NPC: 원장(진료실 ↔ 치료실), 간호조무사(접수대 → 탕전실 → 치료실)
- 조작: 왼쪽 아래 손잡이 또는 WASD 로 걷기, 화면 끌기로 둘러보기, 두 손가락 · 휠로 가까이 · 멀리
- 건물 안에 들어가면 그 채의 지붕이 흐려져요

## 다음 단계

1. 맵 다듬기 (비율 · 색 · 시점 · 휴대폰 속도)
2. 로빈토큰으로 사는 아이템 · 치장템 (`RobinApp.pay` · `owned` · `balance` · `use`)
3. 사이트 게시판과 연동되는 방명록 (운영자 쪽 기능 필요)
4. 최종 빌드: `app/` 세 파일 + `icon.png`(512×512) + `robin-app.json` 을 운영자에게 전달

## 로컬에서 보기

```sh
sh tools/check.sh
# 미리보기와 같은 묶음으로 열기
mkdir -p /tmp/mc && cp app/* /tmp/mc/ && cp -r preview/kit /tmp/mc/kit && sed -i '' 's#"/kit/1/#"kit/1/#g' /tmp/mc/index.html && (cd /tmp/mc && python3 -m http.server 8080)
```
