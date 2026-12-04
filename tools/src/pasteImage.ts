export const safeEmbeddedImage = (url: string) =>
  /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(url) &&
  url.length < 3 * 1024 * 1024;
