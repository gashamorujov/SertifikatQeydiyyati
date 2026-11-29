// Ümumi konfiqurasiya. Firebase veb açarı brauzer üçün açıq məlumatdır (qorunma database.rules.json ilə təmin olunur).
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCjhP79Vq25uYwMPzBOs-MUv92-MF5D-ms",
  authDomain: "examresult-21cf3.firebaseapp.com",
  databaseURL: "https://examresult-21cf3-default-rtdb.firebaseio.com",
  projectId: "examresult-21cf3",
  storageBucket: "examresult-21cf3.firebasestorage.app",
  messagingSenderId: "889924282994",
  appId: "1:889924282994:web:9d3a305af145228cce70eb",
};
export const FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.14.1/";
export const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";

export const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
export const DEFAULT_MODEL = "google/gemini-2.5-flash";
export const AI_IMAGE_MAX = 2048;
export const LOCAL_IMAGE_MAX = 2200;

// Admin bölməsinin ilkin giriş kodu (bazada dəyişdirilənə qədər). Kod bazada SHA-256 hash kimi saxlanılır.
export const DEFAULT_ADMIN_CODE = "micro";

// Şəkil dəstəyini yoxlamaq üçün kiçik test şəkli (128x64 JPEG)
export const TEST_IMAGE = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABAAIADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD6pooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiortp0tpGs44pbgD5ElkMasfQsFYge+DQBLRXA2njPXbiLTyNB0xZL7VbnSolOqyYDwfad7sfs/AP2ZsYB+8M4xV7U/Ft7Yavb6U+m2b6i1st08P2/aZQXZStvujHnOoXJB2Y3Jz81AHYUVzFjrmtT+LrvRptJ06OG1ghunuE1B2YxyvMq4TyR837g5G7HI5NEXia8bV/EVg2iTq+mWsV1bqsys94JGnUYUcJkwHGSeGBIXpQB09FcVP4yvYNL1G4n02wgk026e3vJZ9S8u0iAjRwwmMe458xVxs+8GB6c9To19/aej2N/5Ett9qgjn8mYYePcobaw7EZwaALlFFFABRRRQAUUUUAFFFFABRRRQBw+p+A/tmk2Fn9qsZvsmsXerbb6w+0Qyee1yfLaPev3ftPDZ6oDgZ4frHgy71TShpkuo6fFp726wSW8Wm7UhKlsSW37zML4YDJ3gFVIA5z2tFAGXb6T5PifUNY87d9rs7a08nZjZ5Lztu3Z5z5+MY42988VL7Q7ttU1rUdN1FLS8v9PgsoXe380W7RPOwkxuG7/X/d4+71OcDfooA4+y8L6tY6PaWdnrFlFJAJUf/QHeGdJMFmkRpiWl3AtvLc7myDk10eh6dHpGi6fpsMkkkVnbx26PIcuwRQoLHuTjmrtFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFAH//2Q==";
