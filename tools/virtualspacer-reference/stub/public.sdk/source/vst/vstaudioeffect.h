// VST3 SDK 대신: processor.cpp를 그대로 컴파일하기 위한 최소한의 가짜 정의 (검증용)
#pragma once
#include <cstdint>
#include <math.h>
// MSVC는 std::sinf/cosf를 허용하지만 GCC는 아니라서 (원본 코드는 그대로 두고 여기서 맞춘다)
namespace std { using ::sinf; using ::cosf; }
#define PLUGIN_API
#define SMTG_OVERRIDE override
#define STR16(x) x
namespace Steinberg {
using tresult = int32_t; using int32 = int32_t; using TBool = bool;
enum { kResultOk = 0, kResultTrue = 0, kResultFalse = 1 };
struct FUnknown {}; struct IBStream {};
namespace Vst {
using ParamValue = double; using ParamID = uint32_t;
enum { kSample32 = 0, kSample64 = 1 };
namespace SpeakerArr { const int kStereo = 3; }
struct ProcessSetup { double sampleRate = 44100; };
struct IParamValueQueue {
  virtual ParamID getParameterId() = 0; virtual int32 getPointCount() = 0;
  virtual tresult getPoint(int32 index, int32& offset, ParamValue& value) = 0; virtual ~IParamValueQueue() {}
};
struct IParameterChanges {
  virtual int32 getParameterCount() = 0; virtual IParamValueQueue* getParameterData(int32 index) = 0; virtual ~IParameterChanges() {}
};
struct AudioBusBuffers { int32 numChannels = 0; float** channelBuffers32 = nullptr; };
struct ProcessData {
  IParameterChanges* inputParameterChanges = nullptr; int32 numInputs = 0, numOutputs = 0, numSamples = 0;
  AudioBusBuffers* inputs = nullptr; AudioBusBuffers* outputs = nullptr;
};
struct IAudioProcessor : FUnknown {};
struct AudioEffect : IAudioProcessor {
  virtual ~AudioEffect() {}
  virtual tresult initialize(FUnknown*) { return kResultOk; }
  virtual tresult terminate() { return kResultOk; }
  virtual tresult setActive(TBool) { return kResultOk; }
  virtual tresult setupProcessing(ProcessSetup&) { return kResultOk; }
  virtual tresult canProcessSampleSize(int32) { return kResultOk; }
  virtual tresult process(ProcessData&) = 0;
  virtual tresult setState(IBStream*) { return kResultOk; }
  virtual tresult getState(IBStream*) { return kResultOk; }
  template <class T> void setControllerClass(const T&) {}
  void addAudioInput(const char*, int) {} void addAudioOutput(const char*, int) {}
};
} }
