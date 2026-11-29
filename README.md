# Sertifikat reyestri

Sertifikat şəkillərindən nömrə, ad-soyad-ata adı, kurs adı və verilmə tarixini avtomatik oxuyan **tam statik** veb sayt.
Server, Python və build addımı yoxdur: qovluğu istənilən statik hostinqə (Netlify, Vercel, GitHub Pages, Cloudflare Pages, Firebase Hosting, öz serveriniz) yükləmək kifayətdir.

> Sayt ES modullarından istifadə edir, ona görə `file://` ilə yox, http(s) üzərindən açılmalıdır (hostinqdə avtomatik belədir; yerli yoxlama üçün `npx serve` və ya `python -m http.server`).

## Quruluş

```
index.html            səhifə
css/app.css           dizayn
js/main.js            analiz növbəsi, nəticələr, baza, kurslar
js/openrouter.js      OpenRouter klienti, test, pulsuz modellərin tapılması, avtomatik keçid
js/admin.js           OpenRouter admin paneli (giriş kodu ilə)
js/ocr.js             brauzerdə yerli OCR (Tesseract.js) və mətn təhlili
js/parse.js           normallaşdırma, yoxlama, CSV/TSV
js/firebase.js        canlı baza (Firebase Realtime Database)
js/config.js          Firebase konfiqurasiyası və ümumi parametrlər
database.rules.json   Firebase qaydaları
tests/                Node testləri: node --test tests/*.test.mjs
```

## Quraşdırma (bir dəfə)

1. Firebase konsolu, **Realtime Database, Rules** bölməsinə `database.rules.json` məzmununu yapışdırın və Publish edin.
   Sayt serverə yox, birbaşa bazaya yazır, ona görə köhnə qayda (`.write: false`) işləməyəcək.
2. **Authentication, Sign-in method** bölməsində **Anonymous** aktiv olmalıdır.
3. Başqa Firebase layihəsi istifadə etmək istəsəniz `js/config.js` faylındakı `FIREBASE_CONFIG` dəyərini dəyişin.

## Analiz necə işləyir

- Şəkil seçildikdə (Kamera düyməsi telefonun öz kamera tətbiqini tam ekranda açır) analiz avtomatik başlayır, bir neçə şəkil paralel işlənir.
- **Aktiv OpenRouter açarı varsa** analiz AI ilə aparılır. Yoxdursa və ya bütün açarlar uğursuz olarsa, brauzerdə yerli OCR (Tesseract.js, ilk istifadədə lazımi fayllar yüklənir) işləyir.
- Eyni şəkildə bir neçə sertifikat avtomatik ayrılır və hər biri ayrıca sətir olur. Xəbərdarlığı olan sətirlər "Yoxlayın" ilə işarələnir.
- "Əmin olunan nəticələri avtomatik bazaya yaz" seçimi təmiz sətirləri dərhal yazır (bazada olan nömrələrin üstündən yazmır).

## OpenRouter bölməsi

Bölməyə daxil olmaq üçün giriş kodu tələb olunur. İlkin kod: **micro**. Kodu bölmənin içindən istədiyiniz vaxt dəyişə bilərsiniz; dəyişiklik bütün cihazlarda dərhal qüvvəyə minir (digər açıq sessiyalar avtomatik kilidlənir). Kod bazada SHA-256 hash kimi saxlanılır.

- **OpenRouter 1** əsas açardır, **OpenRouter 2** ehtiyatdır. Hər ikisi üçün tək model seçilir.
- **OpenRouter 3, 4, 5 ...** ("Yeni OpenRouter əlavə et") şəkil dəstəkləyən **bütün pulsuz modelləri** istifadə edir. Açarı yazıb əlavə etdikdə avtomatik test olunur və aktiv olur.
- "Aktiv et" açarı, modeli və şəkil dəstəyini canlı yoxlayır; yalnız test keçərsə aktivləşir.
- Şəkil əvvəlcə aktiv olan ən kiçik nömrəli açarla oxunur. Limit, balans, açar və ya şəbəkə xətası olarsa avtomatik növbəti aktiv açara keçir. Pulsuz modellərdə bir model uğursuz olarsa növbəti pulsuz model sınanır. Problemli açar/model qısa müddət atlanır.
- "Deaktiv et" açarı zəncirdən çıxarır (açar saxlanılır). Hamısı deaktivdirsə yerli OCR işləyir.
- Ayarlar Firebase-də saxlanılır, ona görə dəyişiklik hamıya canlı tətbiq olunur.

### Təhlükəsizlik haqqında

Sayt statik olduğu üçün OpenRouter sorğularını hər istifadəçinin brauzeri göndərir. Bu səbəbdən açarlar bazada saxlanılır və saytı açan hər kəs onları texniki olaraq (brauzerin developer alətləri ilə) oxuya bilər. Giriş kodu yalnız paneli gizlədir, açarları qorumur.
Tövsiyə: OpenRouter-də hər açara aşağı kredit limiti qoyun və ya yalnız pulsuz modellər üçün açar istifadə edin. Ciddi qorunma lazımdırsa, sorğuları arxa planda (məs. Cloudflare Worker) göndərmək lazımdır.

## Test

```
node --test tests/*.test.mjs
```
