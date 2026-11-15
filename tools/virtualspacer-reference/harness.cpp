// 원본 processor.cpp를 그대로 돌려서 결과를 파일로 쓴다 (웹 버전과 비교용)
// 사용: harness <sampleRate> <block> <8개 파라미터 0..1> <입력.f32 (L,R 번갈아)> <출력.f32>
#include "processor.h"
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <memory>
using namespace Steinberg; using namespace Steinberg::Vst;

struct Queue : IParamValueQueue { ParamID id; double v; Queue(ParamID i, double x) : id(i), v(x) {}
  ParamID getParameterId() override { return id; } int32 getPointCount() override { return 1; }
  tresult getPoint(int32, int32& o, ParamValue& val) override { o = 0; val = v; return kResultTrue; } };
struct Changes : IParameterChanges { std::vector<Queue> q;
  int32 getParameterCount() override { return (int32)q.size(); } IParamValueQueue* getParameterData(int32 i) override { return &q[i]; } };

// protected 멤버에 손대지 않고 그대로 쓰기 위한 얇은 파생 클래스
struct P : MyCompanyName::Virtualspacer2Processor {};

int main(int argc, char** argv) {
  if (argc != 14) { fprintf(stderr, "usage\n"); return 1; }
  double sr = atof(argv[1]); int block = atoi(argv[2]);
  double params[8]; for (int i = 0; i < 8; i++) params[i] = atof(argv[3 + i]);
  FILE* f = fopen(argv[11], "rb"); fseek(f, 0, SEEK_END); long bytes = ftell(f); fseek(f, 0, SEEK_SET);
  long frames = bytes / 8; std::vector<float> inter(frames * 2); fread(inter.data(), 4, frames * 2, f); fclose(f);
  std::vector<float> inL(frames), inR(frames), outL(frames), outR(frames);
  for (long i = 0; i < frames; i++) { inL[i] = inter[2 * i]; inR[i] = inter[2 * i + 1]; }

  auto p = std::make_unique<P>();
  p->initialize(nullptr); ProcessSetup setup; setup.sampleRate = sr; p->setupProcessing(setup); p->setActive(true);
  Changes ch; for (int i = 0; i < 8; i++) ch.q.emplace_back(i, params[i]);
  for (long pos = 0; pos < frames; pos += block) {
    int n = (int)std::min<long>(block, frames - pos);
    float* ins[2] = { inL.data() + pos, inR.data() + pos }; float* outs[2] = { outL.data() + pos, outR.data() + pos };
    AudioBusBuffers ib{2, ins}, ob{2, outs};
    ProcessData d; d.inputParameterChanges = pos == 0 ? &ch : nullptr; d.numInputs = 1; d.numOutputs = 1; d.numSamples = n; d.inputs = &ib; d.outputs = &ob;
    p->process(d);
  }
  FILE* o = fopen(argv[12], "wb");
  for (long i = 0; i < frames; i++) { fwrite(&outL[i], 4, 1, o); fwrite(&outR[i], 4, 1, o); }
  fclose(o); (void)argv[13]; return 0;
}
