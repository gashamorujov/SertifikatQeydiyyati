# Sertifikat reyestri

Sertifikat şəkillərindən nömrə, ad-soyad-ata adı, kurs adı və verilmə tarixini avtomatik oxuyan **tam statik** veb sayt.
Server, Python və build addımı yoxdur: qovluğu istənilən statik hostinqə (Netlify, Vercel, GitHub Pages, Cloudflare Pages, Firebase Hosting, öz serveriniz) yükləmək kifayətdir.

> Sayt ES modullarından istifadə edir, ona görə `file://` ilə yox, http(s) üzərindən açılmalıdır (hostinqdə avtomatik belədir; yerli yoxlama üçün `npx serve` və ya `python -m http.server`).

## Quruluş

```
index.html            səhifə
css/app.css           dizayn
js/main.js            analiz növbəsi, nəticələr, baza, kurslar
js/openrouter.js      OpenRouter klienti, test, pulsuz modellərin tapılması, bütün açarlar arasında avtomatik keçid
js/providers.js       Gemini və Groq klientləri (açar + əl ilə yazılan model, test, analiz)
js/ai-common.js       ortaq hissələr: sistem təlimatı, JSON oxuyucu, xəta sinfi
js/admin.js           AI admin paneli (giriş kodu ilə): OpenRouter, Gemini, Groq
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
- **Aktiv AI açarı varsa** (OpenRouter, Gemini və ya Groq) analiz AI ilə aparılır. Yoxdursa və ya bütün açarlar uğursuz olarsa, brauzerdə yerli OCR (Tesseract.js, ilk istifadədə lazımi fayllar yüklənir) işləyir.
- Eyni şəkildə bir neçə sertifikat avtomatik ayrılır və hər biri ayrıca sətir olur. Xəbərdarlığı olan sətirlər "Yoxlayın" ilə işarələnir.

## AI bölməsi (OpenRouter, Gemini, Groq)

Bölmə alt naviqasiyada **OG** adlanır. Yuxarıdakı düymədə aktiv model olduqda yalnız **OG** yazılır (model adı göstərilmir), aktiv model yoxdursa **Yerli OCR**.

Bölməyə daxil olmaq üçün giriş kodu tələb olunur. İlkin kod: **micro**. Kod bir dəfə daxil edildikdən sonra həmin cihazda yadda qalır: səhifə yenilənəndə və ya sayt yenidən açılanda kod soruşulmur (**Çıxış** düyməsi girişi silir). Kodu bölmənin içindən dəyişdikdə bu cihaz açıq qalır, digər cihazlar avtomatik kilidlənir və yeni kodu tələb edir. Kod bazada SHA-256 hash kimi saxlanılır.

### OpenRouter
- Hər açar ayrıca kartdır və istənilən kart sağ yuxarı küncdəki zibil qutusu düyməsi ilə silinir (saxlanılmış açar təsdiqlə bazadan silinir).
- Yeni açar əlavə edərkən rejim seçilir: **Pulsuz modellər** (şəkil dəstəkləyən bütün pulsuz modelləri avtomatik istifadə edir) və ya **Tək model** (özünüz seçdiyiniz model).
- Açarı yazıb **Aktiv et** düyməsini basdıqda açar test olunur və yalnız test keçərsə aktivləşir.

### Gemini, Groq
Hər provayder üçün ayrıca bölmə var. Açarı və **model adını özünüz yazırsınız** (siyahıdan seçilmir), məsələn:

| Provayder | Model nümunəsi | Endpoint |
|---|---|---|
| Gemini | `gemini-3.5-flash-lite` | `generativelanguage.googleapis.com` (açar `x-goog-api-key` başlığı ilə) |
| Groq | `qwen/qwen3.8-27b` | `api.groq.com/openai/v1` |

- "Aktiv et" açarı, model adını və **şəkil dəstəyini canlı sorğu ilə yoxlayır**; yalnız test keçərsə aktivləşir. Səhv açar, yanlış model adı və ya şəkil qəbul etməyən model aydın xəta mesajı ilə rədd edilir.
- Model adının əvvəlindəki `models/` (Gemini) və açarın ətrafındakı boşluq/dırnaq avtomatik təmizlənir.
- "Yeni açar" eyni provayderdən əlavə açar əlavə edir (Gemini 1, Gemini 2 ...).
- Şəkil oxunmalı olduğu üçün **model mütləq şəkil qəbul etməlidir**. Yalnız mətn modelləri test mərhələsində rədd edilir.

### Ümumi iş qaydası
- Sıra: aktiv OpenRouter açarları (nömrə ilə), sonra Gemini, Groq (əlavə olunma sırası ilə).
- Limit, balans, açar və ya şəbəkə xətası olarsa avtomatik növbəti aktiv açara keçir. Pulsuz OpenRouter modellərində bir model uğursuz olarsa növbəti pulsuz model sınanır. Problemli açar/model qısa müddət atlanır.
- "Deaktiv et" açarı zəncirdən çıxarır (açar saxlanılır). Hamısı deaktivdirsə yerli OCR işləyir.
- Ayarlar Firebase-də saxlanılır, ona görə dəyişiklik hamıya canlı tətbiq olunur.

### Təhlükəsizlik haqqında

Sayt statik olduğu üçün AI sorğularını (OpenRouter, Gemini, Groq) hər istifadəçinin brauzeri göndərir. Bu səbəbdən açarlar bazada saxlanılır və saytı açan hər kəs onları texniki olaraq (brauzerin developer alətləri ilə) oxuya bilər. Giriş kodu yalnız paneli gizlədir, açarları qorumur.
Tövsiyə: hər açara aşağı kredit/kvota limiti qoyun və ya yalnız pulsuz limitli açarlar istifadə edin. Ciddi qorunma lazımdırsa, sorğuları arxa planda (məs. Cloudflare Worker) göndərmək lazımdır.

## Test

```
node --test tests/*.test.mjs
```
