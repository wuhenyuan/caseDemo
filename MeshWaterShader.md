# MeshWater Shader 解析

## 1. 概览

- **材质类型**：基于 Three.js `MeshStandardMaterial` 扩展，实现体积光、体积雾、清漆、虹彩、绒毛、各向异性与体积透射等高级特性，适用于动态水面场景。
- **核心文件**：顶点着色器 `packages/three-sdk/temp/meshWater.vert`，片段着色器 `packages/three-sdk/temp/meshWater.frag`。
- **总体流程**：顶点阶段负责几何加工、法线/TBN、阴影与雾数据输出；片段阶段整合材质参数、直接/间接光照、阴影、雾以及折射，最终输出 tone-mapped 的颜色。

## 2. 顶点着色器详解 (`meshWater.vert`)

### 2.1 功能宏与输入声明

着色器开头声明所有需要的宏和基础 uniform/attribute，保证同一份源码可开启或关闭不同特性。

```1:37:packages/three-sdk/temp/meshWater.vert
#define USE_FOG_HEIGHT
#define STANDARD
#define VOLUME_LIGHT
#define FOGS true
#define USE_MAP
#define USE_ENVMAP
#define ENVMAP_MODE_REFLECTION
#define USE_NORMALMAP
#define USE_NORMALMAP_TANGENTSPACE
#define MAP_UV uv
#define NORMALMAP_UV uv
#define USE_SHADOWMAP
#define SHADOWMAP_TYPE_PCF_SOFT
uniform mat4 modelMatrix;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform bool isOrthographic;
```

### 2.2 UV 与 varyings 传递

根据材质开关为每条贴图通路输出独立的 UV，使片段阶段可以直接采样。

```430:504:packages/three-sdk/temp/meshWater.vert
#if defined( USE_UV ) || defined( USE_ANISOTROPY )
    vUv = vec3(uv, 1).xy;
#endif
#ifdef USE_MAP
    vMapUv = (mapTransform * vec3(MAP_UV, 1)).xy;
#endif
#ifdef USE_ALPHAMAP
    vAlphaMapUv = (alphaMapTransform * vec3(ALPHAMAP_UV, 1)).xy;
#endif
#ifdef USE_LIGHTMAP
    vLightMapUv = (lightMapTransform * vec3(LIGHTMAP_UV, 1)).xy;
#endif
#ifdef USE_AOMAP
    vAoMapUv = (aoMapTransform * vec3(AOMAP_UV, 1)).xy;
#endif
#ifdef USE_BUMPMAP
    vBumpMapUv = (bumpMapTransform * vec3(BUMPMAP_UV, 1)).xy;
#endif
#ifdef USE_NORMALMAP
    vNormalMapUv = (normalMapTransform * vec3(NORMALMAP_UV, 1)).xy;
#endif
#ifdef USE_DISPLACEMENTMAP
    vDisplacementMapUv = (displacementMapTransform * vec3(DISPLACEMENTMAP_UV, 1)).xy;
#endif
#ifdef USE_EMISSIVEMAP
    vEmissiveMapUv = (emissiveMapTransform * vec3(EMISSIVEMAP_UV, 1)).xy;
#endif
#ifdef USE_METALNESSMAP
    vMetalnessMapUv = (metalnessMapTransform * vec3(METALNESSMAP_UV, 1)).xy;
#endif
#ifdef USE_ROUGHNESSMAP
    vRoughnessMapUv = (roughnessMapTransform * vec3(ROUGHNESSMAP_UV, 1)).xy;
#endif
#ifdef USE_ANISOTROPYMAP
    vAnisotropyMapUv = (anisotropyMapTransform * vec3(ANISOTROPYMAP_UV, 1)).xy;
#endif
#ifdef USE_CLEARCOATMAP
    vClearcoatMapUv = (clearcoatMapTransform * vec3(CLEARCOATMAP_UV, 1)).xy;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
    vClearcoatNormalMapUv = (clearcoatNormalMapTransform * vec3(CLEARCOAT_NORMALMAP_UV, 1)).xy;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
    vClearcoatRoughnessMapUv = (clearcoatRoughnessMapTransform * vec3(CLEARCOAT_ROUGHNESSMAP_UV, 1)).xy;
#endif
#ifdef USE_IRIDESCENCEMAP
    vIridescenceMapUv = (iridescenceMapTransform * vec3(IRIDESCENCEMAP_UV, 1)).xy;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
    vIridescenceThicknessMapUv = (iridescenceThicknessMapTransform * vec3(IRIDESCENCE_THICKNESSMAP_UV, 1)).xy;
#endif
#ifdef USE_SHEEN_COLORMAP
    vSheenColorMapUv = (sheenColorMapTransform * vec3(SHEEN_COLORMAP_UV, 1)).xy;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
    vSheenRoughnessMapUv = (sheenRoughnessMapTransform * vec3(SHEEN_ROUGHNESSMAP_UV, 1)).xy;
#endif
#ifdef USE_SPECULARMAP
    vSpecularMapUv = (specularMapTransform * vec3(SPECULARMAP_UV, 1)).xy;
#endif
#ifdef USE_SPECULAR_COLORMAP
    vSpecularColorMapUv = (specularColorMapTransform * vec3(SPECULAR_COLORMAP_UV, 1)).xy;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
    vSpecularIntensityMapUv = (specularIntensityMapTransform * vec3(SPECULAR_INTENSITYMAP_UV, 1)).xy;
#endif
#ifdef USE_TRANSMISSIONMAP
    vTransmissionMapUv = (transmissionMapTransform * vec3(TRANSMISSIONMAP_UV, 1)).xy;
#endif
#ifdef USE_THICKNESSMAP
    vThicknessMapUv = (thicknessMapTransform * vec3(THICKNESSMAP_UV, 1)).xy;
#endif
```

### 2.3 形变、蒙皮与法线基的构建

形变目标和骨骼动画在顶点阶段完成混合，同时更新法线与切线以保证镜面正确性。

```526:602:packages/three-sdk/temp/meshWater.vert
vec3 objectNormal = vec3(normal);
#ifdef USE_TANGENT
    vec3 objectTangent = vec3(tangent.xyz);
#endif
#ifdef USE_MORPHTARGETS
    objectNormal *= morphTargetBaseInfluence;
    #ifdef MORPHTARGETS_TEXTURE
    for(int i = 0; i < MORPHTARGETS_COUNT; i++) {
        if(morphTargetInfluences[i] != 0.0f) {
            objectNormal += getMorph(gl_VertexID, i, 1).xyz * morphTargetInfluences[i];
        }
    }
    #else
    objectNormal += morphNormal0 * morphTargetInfluences[0];
    objectNormal += morphNormal1 * morphTargetInfluences[1];
    objectNormal += morphNormal2 * morphTargetInfluences[2];
    objectNormal += morphNormal3 * morphTargetInfluences[3];
    #endif
#endif
#ifdef USE_SKINNING
    mat4 boneMatX = getBoneMatrix(skinIndex.x);
    mat4 boneMatY = getBoneMatrix(skinIndex.y);
    mat4 boneMatZ = getBoneMatrix(skinIndex.z);
    mat4 boneMatW = getBoneMatrix(skinIndex.w);
    mat4 skinMatrix = mat4(0.0f);
    skinMatrix += skinWeight.x * boneMatX;
    skinMatrix += skinWeight.y * boneMatY;
    skinMatrix += skinWeight.z * boneMatZ;
    skinMatrix += skinWeight.w * boneMatW;
    skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
    objectNormal = vec4(skinMatrix * vec4(objectNormal, 0.0f)).xyz;
    #ifdef USE_TANGENT
    objectTangent = vec4(skinMatrix * vec4(objectTangent, 0.0f)).xyz;
    #endif
#endif
#ifndef FLAT_SHADED
    vNormal = normalize(normalMatrix * objectNormal);
    #ifdef USE_TANGENT
    vec3 transformedTangent = (modelViewMatrix * vec4(objectTangent, 0.0f)).xyz;
    vTangent = normalize(transformedTangent);
    vBitangent = normalize(cross(vNormal, vTangent) * tangent.w);
    #endif
#endif
```

### 2.4 位移与空间转换

位移贴图通过法线方向偏移顶点，同时计算视空间和世界空间坐标，并准备阴影与雾所需的额外数据。

```585:735:packages/three-sdk/temp/meshWater.vert
vec3 transformed = vec3(position);
#ifdef USE_MORPHTARGETS
    transformed *= morphTargetBaseInfluence;
    #ifdef MORPHTARGETS_TEXTURE
    for(int i = 0; i < MORPHTARGETS_COUNT; i++) {
        if(morphTargetInfluences[i] != 0.0f) {
            transformed += getMorph(gl_VertexID, i, 0).xyz * morphTargetInfluences[i];
        }
    }
    #else
    transformed += morphTarget0 * morphTargetInfluences[0];
    transformed += morphTarget1 * morphTargetInfluences[1];
    transformed += morphTarget2 * morphTargetInfluences[2];
    transformed += morphTarget3 * morphTargetInfluences[3];
    #ifndef USE_MORPHNORMALS
    transformed += morphTarget4 * morphTargetInfluences[4];
    transformed += morphTarget5 * morphTargetInfluences[5];
    transformed += morphTarget6 * morphTargetInfluences[6];
    transformed += morphTarget7 * morphTargetInfluences[7];
    #endif
    #endif
#endif
#ifdef USE_SKINNING
    vec4 skinVertex = bindMatrix * vec4(transformed, 1.0f);
    vec4 skinned = vec4(0.0f);
    skinned += boneMatX * skinVertex * skinWeight.x;
    skinned += boneMatY * skinVertex * skinWeight.y;
    skinned += boneMatZ * skinVertex * skinWeight.z;
    skinned += boneMatW * skinVertex * skinWeight.w;
    transformed = (bindMatrixInverse * skinned).xyz;
#endif
#ifdef USE_DISPLACEMENTMAP
    transformed += normalize(objectNormal) * (texture2D(displacementMap, vDisplacementMapUv).x * displacementScale + displacementBias);
#endif
vec4 mvPosition = vec4(transformed, 1.0f);
#ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
vViewPosition = -mvPosition.xyz;
vec4 worldPosition = vec4(transformed, 1.0f);
#ifdef USE_INSTANCING
    worldPosition = instanceMatrix * worldPosition;
#endif
worldPosition = modelMatrix * worldPosition;
vec3 shadowWorldNormal = inverseTransformDirection(normalMatrix * objectNormal, viewMatrix);
vec4 shadowWorldPosition = worldPosition + vec4(shadowWorldNormal * directionalLightShadows[0].shadowNormalBias, 0.0);
vDirectionalShadowCoord[0] = directionalShadowMatrix[0] * shadowWorldPosition;
vFogsDepth = -mvPosition.z;
vFogsWorldPosition = vec3(modelMatrix * vec4(position.xyz, 1.0f));
vViewProjectionForFog = viewMatrix;
#ifdef USE_TRANSMISSION
    vWorldPosition = worldPosition.xyz;
#endif
```

## 3. 片段着色器详解 (`meshWater.frag`)

### 3.1 宏配置与色彩空间

片段着色器保持与顶点端一致的功能宏，并提供线性到 Display-P3 的转换函数，为最终输出的色彩空间做好准备。

```1:52:packages/three-sdk/temp/meshWater.frag
#define USE_ENVMAP
#define ENVMAP_TYPE_CUBE_UV
#define ENVMAP_MODE_REFLECTION
#define ENVMAP_BLENDING_NONE
#define CUBEUV_TEXEL_WIDTH 0.0013020833333333333
#define CUBEUV_TEXEL_HEIGHT 0.0009765625
#define CUBEUV_MAX_MIP 8.0
#define USE_NORMALMAP
#define USE_NORMALMAP_TANGENTSPACE
#define USE_SHADOWMAP
#define SHADOWMAP_TYPE_PCF_SOFT
uniform mat4 viewMatrix;
uniform vec3 cameraPosition;
uniform bool isOrthographic;
uniform vec4 glossColor;
const mat3 LINEAR_SRGB_TO_LINEAR_DISPLAY_P3 = mat3(
vec3( 0.8224621, 0.177538, 0.0 ), vec3( 0.0331941, 0.9668058, 0.0 ), vec3( 0.0170827, 0.0723974, 0.9105199 )
);
```

### 3.2 `PhysicalMaterial` 构建

根据启用的贴图和宏构建 `PhysicalMaterial`，同时计算几何粗糙度补偿、清漆、虹彩、绒毛与各向异性的参数。

```2098:2179:packages/three-sdk/temp/meshWater.frag
PhysicalMaterial material;
material.diffuseColor = diffuseColor.rgb * ( 1.0 - metalnessFactor );
vec3 dxy = max( abs( dFdx( nonPerturbedNormal ) ), abs( dFdy( nonPerturbedNormal ) ) );
float geometryRoughness = max( max( dxy.x, dxy.y ), dxy.z );
material.roughness = max( roughnessFactor, 0.0525 );
material.roughness += geometryRoughness;
material.roughness = min( material.roughness, 1.0 );
#ifdef IOR
    material.ior = ior;
    #ifdef USE_SPECULAR
        float specularIntensityFactor = specularIntensity;
        vec3 specularColorFactor = specularColor;
        #ifdef USE_SPECULAR_COLORMAP
            specularColorFactor *= texture2D( specularColorMap, vSpecularColorMapUv ).rgb;
        #endif
        #ifdef USE_SPECULAR_INTENSITYMAP
            specularIntensityFactor *= texture2D( specularIntensityMap, vSpecularIntensityMapUv ).a;
        #endif
        material.specularF90 = mix( specularIntensityFactor, 1.0, metalnessFactor );
    #else
        float specularIntensityFactor = 1.0;
        vec3 specularColorFactor = vec3( 1.0 );
        material.specularF90 = 1.0;
    #endif
    material.specularColor = mix( min( pow2( ( material.ior - 1.0 ) / ( material.ior + 1.0 ) ) * specularColorFactor, vec3( 1.0 ) ) * specularIntensityFactor, diffuseColor.rgb, metalnessFactor );
#else
    material.specularColor = mix( vec3( 0.04 ), diffuseColor.rgb, metalnessFactor );
    material.specularF90 = 1.0;
#endif
#ifdef USE_CLEARCOAT
    material.clearcoat = clearcoat;
    material.clearcoatRoughness = clearcoatRoughness;
    material.clearcoatF0 = vec3( 0.04 );
    material.clearcoatF90 = 1.0;
    #ifdef USE_CLEARCOATMAP
        material.clearcoat *= texture2D( clearcoatMap, vClearcoatMapUv ).x;
    #endif
    #ifdef USE_CLEARCOAT_ROUGHNESSMAP
        material.clearcoatRoughness *= texture2D( clearcoatRoughnessMap, vClearcoatRoughnessMapUv ).y;
    #endif
    material.clearcoat = saturate( material.clearcoat );
    material.clearcoatRoughness = max( material.clearcoatRoughness, 0.0525 );
    material.clearcoatRoughness += geometryRoughness;
    material.clearcoatRoughness = min( material.clearcoatRoughness, 1.0 );
#endif
#ifdef USE_IRIDESCENCE
    material.iridescence = iridescence;
    material.iridescenceIOR = iridescenceIOR;
    #ifdef USE_IRIDESCENCEMAP
        material.iridescence *= texture2D( iridescenceMap, vIridescenceMapUv ).r;
    #endif
    #ifdef USE_IRIDESCENCE_THICKNESSMAP
        material.iridescenceThickness = (iridescenceThicknessMaximum - iridescenceThicknessMinimum) * texture2D( iridescenceThicknessMap, vIridescenceThicknessMapUv ).g + iridescenceThicknessMinimum;
    #else
        material.iridescenceThickness = iridescenceThicknessMaximum;
    #endif
#endif
#ifdef USE_SHEEN
    material.sheenColor = sheenColor;
    #ifdef USE_SHEEN_COLORMAP
        material.sheenColor *= texture2D( sheenColorMap, vSheenColorMapUv ).rgb;
    #endif
    material.sheenRoughness = clamp( sheenRoughness, 0.07, 1.0 );
    #ifdef USE_SHEEN_ROUGHNESSMAP
        material.sheenRoughness *= texture2D( sheenRoughnessMap, vSheenRoughnessMapUv ).a;
    #endif
#endif
#ifdef USE_ANISOTROPY
    #ifdef USE_ANISOTROPYMAP
        mat2 anisotropyMat = mat2( anisotropyVector.x, anisotropyVector.y, - anisotropyVector.y, anisotropyVector.x );
        vec3 anisotropyPolar = texture2D( anisotropyMap, vAnisotropyMapUv ).rgb;
        vec2 anisotropyV = anisotropyMat * normalize( 2.0 * anisotropyPolar.rg - vec2( 1.0 ) ) * anisotropyPolar.b;
    #else
        vec2 anisotropyV = anisotropyVector;
    #endif
    material.anisotropy = length( anisotropyV );
    anisotropyV /= material.anisotropy;
    material.anisotropy = saturate( material.anisotropy );
    material.alphaT = mix( pow2( material.roughness ), 1.0, pow2( material.anisotropy ) );
    material.anisotropyT = tbn[ 0 ] * anisotropyV.x - tbn[ 1 ] * anisotropyV.y;
    material.anisotropyB = tbn[ 1 ] * anisotropyV.x + tbn[ 0 ] * anisotropyV.y;
#endif
```

这一段展示了材质各个可选通道的叠加方式：当宏开启时逐项乘贴图，再通过 `saturate` 与几何粗糙度进行稳定性处理。

### 3.3 直接与间接光照

- `RE_Direct_Physical` 采用 GGX 模型计算镜面与漫反射。
- `RE_Direct_Gloss` 提供光泽度控制的高光路径。
- `RE_IndirectSpecular` 将环境反射、清漆反射和多次散射综合考虑。

```1079:1140:packages/three-sdk/temp/meshWater.frag
float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
vec3 irradiance = dotNL * directLight.color;
#ifdef USE_CLEARCOAT
    float dotNLcc = saturate( dot( geometryClearcoatNormal, directLight.direction ) );
    vec3 ccIrradiance = dotNLcc * directLight.color;
    clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material );
#endif
#ifdef USE_SHEEN
    sheenSpecularDirect += irradiance * BRDF_Sheen( directLight.direction, geometryViewDir, geometryNormal, material.sheenColor, material.sheenRoughness );
#endif
reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
```

### 3.4 体积光与雾

体积光从压缩纹理中解析多个光源逐一累加；雾化系统结合高度雾和体积雾 LUT，支持天空颜色混合和终止距离渐隐。

```2368:2398:packages/three-sdk/temp/meshWater.frag
vec2 lUv = floor(gl_FragCoord.xy / pixelRatio / resolutionData.xy * screenSubdivide) / screenSubdivide + resolutionData.zw;
vec4 chunk = texture2D(resolutionTexture, lUv);
for (int i = 0; i < 4; i++) {
    float chunkVal = chunk.x;
    chunk.xyzw = chunk.yzwx;
    if(chunkVal == 0.) {
        continue;
    }
    float chunkDiv = 8388608.;
    for (int j = 0; j < passageCount; j++) {
        if (chunkVal < chunkDiv) {
            chunkDiv *= 0.5;
            continue;
        }
        chunkVal -= chunkDiv;
        chunkDiv *= 0.5;
        VLight vLight;
        float uvx = (float(passageCount * i + j) + 0.5) / lightCount;
        vec4 lightData = texture2D(volumeLightTexture, vec2( uvx, 0.));
        vec4 lightColor = texture2D(volumeLightTexture, vec2( uvx, 1.));
        vLight.position = lightData.xyz;
        vLight.distance = lightData.w;
        vLight.color = lightColor.rgb;
        vLight.decay = lightColor.a;
        getVolumeLightInfo( vLight, geometryPosition, directLight );
        RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    }
}
```

## 4. 体积透射（折射）详解

体积透射模块在 `USE_TRANSMISSION` 开启时执行，流程包括折射方向计算、屏幕空间采样、光谱衰减和 Fresnel 混合：

1. **双三次采样函数**：`bicubic` 与 `textureBicubic` 根据 Lod 对传输缓冲执行平滑插值，避免折射结果出现块状伪影。
2. **折射向量与厚度**：`getVolumeTransmissionRay` 通过 `refract` 得到折射方向，使用模型缩放和厚度估算射线路径长度。
3. **LOD 选择**：`getTransmissionSample` 根据 IOR 调节粗糙度，选择合适的 MIP 来匹配模糊程度。
4. **Beer-Lambert 衰减**：`volumeAttenuation` 按照传输距离和衰减颜色计算指数量衰减，模拟水体对不同波长的吸收。
5. **Fresnel 混合**：`getIBLVolumeRefraction` 将折射光与环境 BRDF 输出的反射项结合，确保视角越斜折射越弱、反射越强。

```1180:1272:packages/three-sdk/temp/meshWater.frag
uniform sampler2D transmissionSamplerMap;
uniform mat4 modelMatrix;
uniform mat4 projectionMatrix;
varying vec3 vWorldPosition;
vec4 textureBicubic( sampler2D sampler, vec2 uv, float lod ) {
    vec2 fLodSize = vec2( textureSize( sampler, int( lod ) ) );
    vec2 cLodSize = vec2( textureSize( sampler, int( lod + 1.0 ) ) );
    vec2 fLodSizeInv = 1.0 / fLodSize;
    vec2 cLodSizeInv = 1.0 / cLodSize;
    vec4 fSample = bicubic( sampler, uv, vec4( fLodSizeInv, fLodSize ), floor( lod ) );
    vec4 cSample = bicubic( sampler, uv, vec4( cLodSizeInv, cLodSize ), ceil( lod ) );
    return mix( fSample, cSample, fract( lod ) );
}
vec3 getVolumeTransmissionRay( const in vec3 n, const in vec3 v, const in float thickness, const in float ior, const in mat4 modelMatrix ) {
    vec3 refractionVector = refract( - v, normalize( n ), 1.0 / ior );
    vec3 modelScale;
    modelScale.x = length( vec3( modelMatrix[ 0 ].xyz ) );
    modelScale.y = length( vec3( modelMatrix[ 1 ].xyz ) );
    modelScale.z = length( vec3( modelMatrix[ 2 ].xyz ) );
    return normalize( refractionVector ) * thickness * modelScale;
}
vec4 getTransmissionSample( const in vec2 fragCoord, const in float roughness, const in float ior ) {
    float lod = log2( transmissionSamplerSize.x ) * applyIorToRoughness( roughness, ior );
    return textureBicubic( transmissionSamplerMap, fragCoord.xy, lod );
}
vec3 volumeAttenuation( const in float transmissionDistance, const in vec3 attenuationColor, const in float attenuationDistance ) {
    if ( isinf( attenuationDistance ) ) {
        return vec3( 1.0 );
    }
    vec3 attenuationCoefficient = -log( attenuationColor ) / attenuationDistance;
    vec3 transmittance = exp( - attenuationCoefficient * transmissionDistance );
    return transmittance;
}
vec4 getIBLVolumeRefraction( const in vec3 n, const in vec3 v, const in float roughness, const in vec3 diffuseColor, const in vec3 specularColor, const in float specularF90, const in vec3 position, const in mat4 modelMatrix, const in mat4 viewMatrix, const in mat4 projMatrix, const in float ior, const in float thickness, const in vec3 attenuationColor, const in float attenuationDistance ) {
    vec3 transmissionRay = getVolumeTransmissionRay( n, v, thickness, ior, modelMatrix );
    vec3 refractedRayExit = position + transmissionRay;
    vec4 ndcPos = projMatrix * viewMatrix * vec4( refractedRayExit, 1.0 );
    vec2 refractionCoords = ndcPos.xy / ndcPos.w;
    refractionCoords += 1.0;
    refractionCoords /= 2.0;
    vec4 transmittedLight = getTransmissionSample( refractionCoords, roughness, ior );
    vec3 transmittance = diffuseColor * volumeAttenuation( length( transmissionRay ), attenuationColor, attenuationDistance );
    vec3 attenuatedColor = transmittance * transmittedLight.rgb;
    vec3 F = EnvironmentBRDF( n, v, specularColor, specularF90, roughness );
    float transmittanceFactor = ( transmittance.r + transmittance.g + transmittance.b ) / 3.0;
    return vec4( ( 1.0 - F ) * attenuatedColor, 1.0 - ( 1.0 - transmittedLight.a ) * transmittanceFactor );
}
```

该模块最终生成的 RGBA 含义：RGB 为经过折射与吸收后的透射颜色，Alpha 为与环境混合时使用的透明度权重。

## 5. 数据流总结（详细版）

1. **顶点输入 → 几何处理**：属性数据进入顶点着色器，先按宏执行形变与骨骼蒙皮，再将位移贴图作用在物体法线上。
2. **空间变换 → varyings 输出**：构建视空间 TBN、视空间位置、世界空间坐标以及阴影/雾相关矩阵，全部通过 varying 传至片段阶段。
3. **片段材质装配**：片段着色器根据 varying UV 采样各类贴图，结合 uniform 构造 `PhysicalMaterial`，并应用几何粗糙度、清漆、虹彩、绒毛、各向异性的额外参数。
4. **光照与阴影**：执行定向光（含自定义 Gloss）和环境光照，按需叠加体积光、AO 与多次散射；阴影部分根据宏选择 PCF/PCF Soft/VSM/CSM。
5. **体积特效**：高度雾与体积雾 LUT 叠加背景散射，体积透射模块根据折射路径从屏幕缓冲采样颜色并衰减。
6. **最终合成**：整合漫反射、镜面、自发光、清漆、绒毛、体积光与折射贡献，执行 tone mapping 与色彩空间转换，输出可选预乘 Alpha 的帧缓冲颜色。

## 6. 维护与扩展建议

- **宏管理**：新增功能请遵循现有宏结构，避免影响未启用的路径。
- **性能注意**：体积光、体积雾、透射、绒毛、清漆同时开启会显著增加 GPU 负载，可结合 Profiler 调整。
- **调试入口**：
  - 几何或法线异常 → 检查顶点阶段（形变、蒙皮、位移、TBN）。
  - 光照阴影问题 → 聚焦 `RE_Direct*`、`RE_Indirect*`、`getShadow` 系列函数。
  - 雾与体积异常 → 检查 `calculateHeightFogWithCoord`、`combineVolumetricFog` 和体积光循环。
- **结构优化**：可将共用逻辑封装为函数或放入 `PhysicalMaterial`，同时注意 varying 与 uniform 的数量限制。
