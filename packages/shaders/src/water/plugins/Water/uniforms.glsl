#ifdef WATER
uniform float iTime_Water;
uniform vec2 iResolution_Water;
uniform vec2 cameraNearFar_Water;
uniform float foamWidth_Water;
uniform float depthEffectFactor_Water;
uniform sampler2D deltaZSampler_Water;
uniform sampler2D level0FoamSampler_Water;
uniform sampler2D level1FoamSampler_Water;
uniform sampler2D rampTexture_Water;
#endif
