/**
 * 简易纹理加载：从 URL 加载 image/bitmap，创建 GPUTexture 并返回 view。
 */
export async function loadTexture2D(
  device: GPUDevice,
  url: string,
  format: GPUTextureFormat = "rgba8unorm",
): Promise<GPUTexture> {
  const res = await fetch(url);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);

  const texture = device.createTexture({
    size: [bitmap.width, bitmap.height, 1],
    format,
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });

  device.queue.copyExternalImageToTexture(
    { source: bitmap },
    { texture },
    [bitmap.width, bitmap.height],
  );
  bitmap.close();
  return texture;
}
