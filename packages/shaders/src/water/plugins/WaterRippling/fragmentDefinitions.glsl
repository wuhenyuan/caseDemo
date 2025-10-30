#ifdef WATERRIPPLING
#define MAX_RADIUS 2
#define HASHSCALE1 .1031
#define HASHSCALE3 vec3(.1031, .1030, .0973)
varying vec3 vwPosition;

float hash12_WaterRippling(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * HASHSCALE1);
    p3 += dot(p3, p3.yzx + 19.19);
    return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22_WaterRippling(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * HASHSCALE3);
    p3 += dot(p3, p3.yzx + 19.19);
    return fract((p3.xx + p3.yz) * p3.zy);
}

vec3 calcNormal_WaterRippling(vec2 uv, float iTime) {
    vec2 p0 = floor(uv);
    vec2 circles = vec2(0.);
    float modifiedRainStrength = max(2.0, rainStrength_WaterRippling) / 20.;
    modifiedRainStrength = rainStrength_WaterRippling == 0.0 ? 0.0 : modifiedRainStrength;

    for(int j = -MAX_RADIUS; j <= MAX_RADIUS; ++j) {
        for(int i = -MAX_RADIUS; i <= MAX_RADIUS; ++i) {
            vec2 pi = p0 + vec2(i, j);
            vec2 hsh = pi;
            vec2 p = pi + hash22_WaterRippling(hsh);

            float t = fract(1.0 * iTime + hash12_WaterRippling(hsh));
            vec2 v = p - uv;
            float d = length(v) - (float(MAX_RADIUS) + 1.) * t * modifiedRainStrength;

            float h = 1e-3;
            float d1 = d - h;
            float d2 = d + h;
            float p1 = sin(31. * d1) * smoothstep(-0.6, -0.3, d1) * smoothstep(0., -0.3, d1);
            float p2 = sin(31. * d2) * smoothstep(-0.6, -0.3, d2) * smoothstep(0., -0.3, d2);
            circles += 0.5 * normalize(v) * ((p2 - p1) / (2. * h) * (1. - t) * (1. - t));
        }
    }
    circles /= float((MAX_RADIUS * 2 + 1) * (MAX_RADIUS * 2 + 1));
    vec3 n = vec3(circles, sqrt(1. - dot(circles, circles)));
    return n.xzy;
}
#endif
