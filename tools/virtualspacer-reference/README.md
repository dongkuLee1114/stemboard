# virtualSpacer 원본 비교 도구

웹 버전(`frontend/src/audio/virtualSpacer.ts`)이 원본 VST3 플러그인의 `processor.cpp`와
**샘플 단위로 똑같은 결과**를 내는지 확인할 때 쓴다.

- `stub/` : VST3 SDK 대신 쓰는 최소한의 가짜 헤더 (원본 `processor.cpp`·`processor.h`는 고치지 않고 그대로 컴파일)
- `harness.cpp` : 원본 프로세서를 128샘플 블록으로 돌려 결과를 파일로 쓴다

```bash
# processor.cpp, processor.h 를 이 폴더에 복사한 뒤
g++ -O2 -std=c++17 -Istub -I. -o harness harness.cpp processor.cpp
# 사용: harness <샘플레이트> <블록> <RoomSize Decay PreDelay LowCut HighCut Width EarlyLate Mix (0~1)> <입력.f32> <출력.f32> x
./harness 44100 128 0.5 0.2 0 0 0 0.5 0.5 0.5 in.f32 out.f32 x
```

입력·출력은 L, R이 번갈아 놓인 float32 배열.
`frontend/src/audio/virtualSpacer.fixtures.json`이 이렇게 만든 기준값이고, `virtualSpacer.test.ts`가 웹 버전과 비교한다
(2026-11 확인: 44.1k/48k/96k/8kHz, 여러 설정에서 모든 샘플이 원본과 같음. Chrome AudioWorklet에서도 같음).

원본과 일부러 다르게 한 점: Room Size를 바꿀 때 원본은 잔향 버퍼를 비우지만, 웹에서는 노브를 돌리는 동안 끊기지 않도록 버퍼를 유지한다.
