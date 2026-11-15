#pragma once
namespace Steinberg { enum { kLittleEndian = 0 };
struct IBStreamer { IBStreamer(IBStream*, int) {} bool readFloat(float&) { return true; } bool writeFloat(float) { return true; } }; }
