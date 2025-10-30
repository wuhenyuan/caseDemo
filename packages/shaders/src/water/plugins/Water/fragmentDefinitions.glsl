#ifdef WATER
const float level0FoamUVScale_Water = 50.0;
const float foamPerturbedStrength_Water = 5.0;

varying vec4 vPositionC_Water;
varying vec4 vPositionW_Water;

vec2 shift_Water(vec2 p, float iTime) {
    float d = iTime * 0.2;
    vec2 f = 2.0 * (p + d);
    vec2 q = cos(vec2(cos(f.x - f.y) * cos(f.y), sin(f.x + f.y) * sin(f.y)));
    return q;
}
#endif
