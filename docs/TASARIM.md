# MaintKG: Gerçek bakım kayıtlarından bilgi grafı


## Neden
Bakım iş emirleri serbest metin olarak birikir; içlerindeki bilgi (hangi ekipman, hangi arıza, hangi iş) sorgulanamaz. Amaç bu notları bir bilgi grafına çevirmek, yeni bir notu grafın geçmiş bilgisiyle ilişkilendirmek ve çıkarımın doğruluğunu uzman etiketli veriyle ölçmek.

## Veri
MaintIE (LREC-COLING 2024, MIT lisansı), gerçek maden ekipmanı iş emirleri:
- **Altın set:** 1.076 kayıt, iki uzman etiketledi. Varlıklar 5 üst sınıfta (PhysicalObject, State, Process, Activity, Property), 224 alt sınıf; 6 ilişki tipi (hasPatient, hasPart, isA, hasAgent, contains, hasProperty).
- **Gümüş set:** 7.000 kayıt; bir model etiketledi, bir uzman doğruladı.
- **Bölme:** Veri setinin yayımlanmış sabit bölmesi: eğitim ilk 860, geliştirme sonraki 108, test son 108 kayıt.

## Görev ve ölçüm
- **Varlık tanıma:** Bir varlık, sınırları ve 5 üst sınıftan türü birlikte doğruysa doğru sayılır.
- **İlişki çıkarımı:** İlişki tipi ve iki varlığın sınırları doğruysa doğru sayılır.
- Ölçüler: kesinlik, duyarlılık, F1 (mikro); sınıf bazında kırılım; kayıt başına süre.

## Yöntemler (yaklaşımlar)
1. **Sözlük ve öğrenilmiş kurallar:** Eğitim setindeki varlık ifadelerinden sözlük, en uzun eşleşme. İlişkiler, eğitim setinden sayılan "tür çifti, sıra, mesafe → en olası ilişki" tablosuyla kurulur.
2. **Klasik makine öğrenmesi:** Kelime özellikleriyle (kelime, ekler, biçim, komşular) BIO etiketleyen lojistik regresyon; ilişkiler için varlık çifti sınıflandırıcısı (türler, sıra, mesafe, aradaki kelimeler). Dersin veri madenciliği tarafı.
3. **Yerel dil modeli:** Qwen3 8B, Ollama ile internetsiz. Az örnekli talimat, JSON şema.
- **Öğrenme eğrisi:** 2. yöntem 25, 50, 100, 200, 400 ve 860 eğitim kaydıyla.

Seçilen: üçü birden; projenin sorusu tam olarak bu karşılaştırma.

## Bilgi grafı
Altın ve gümüş setteki 8.076 kayıttan: düğümler ekipman/parça (PhysicalObject), durum (State), süreç (Process) ve iş (Activity); kenarlar uzman ya da doğrulanmış ilişkilerden, ağırlık = kayıt sayısı. İfadeler küçük harfe ve basit tekile indirgenir. Her kenar örnek kayıtları saklar.

## Demo (İngilizce)
**Harita (`index.html`):** Tek ekran, tek iş. 733 ekipman (en az 3 notta geçen) ve aralarındaki 1.977 bağlantı canvas üzerinde. Yerleşim `maintkg/map.py` ile önceden hesaplanır.
1. Açılış: 8.076 not akar, sayaç döner, harita 14 saniyede kurulur (atlanabilir).
2. Not eklenir: kelimeler türüne göre renklenir, harita odak ekipmana yaklaşır, kelimeler kartlarına uçar, sayılar artar, yeni bağlantı kesikli çizilir.
3. Tek cümle cevap: arıza kaç kez görülmüş, en sık ne yapılmış. Eşitlik varsa tek bir iş öne çıkarılmaz.
4. Eklenenler oturum boyunca kalır; Reset ya da sayfayı yenilemek siler. Ekipmana tıklanınca profili açılır.

**Details (`details.html`):** Teknik taraf. Cümle çözümü ve yöntem karşılaştırması, ekipman profilleri, doğruluk tabloları, veri seti.

Sunucusuz kopya: `web/index.html` çift tıklanınca gömülü veriyle açılır; örnek notlar hazır çıktılarla çalışır, serbest metin için `python demo.py` gerekir.

Görsel dil: sade İsviçre üslubu, açık zemin, tek vurgu rengi; varlık türleri renk körlüğüne uygun 5 renk ve ayrıca harf etiketi (O, S, P, A, R) ile ayrılır. Yazı tipi IBM Plex (yerel). Grafikler SVG, her grafiğin tablo karşılığı var.

## Hedef dışı
Türkçe metin, sentetik veri, rol bazlı paneller.

## Klasör
`maintkg/` (Python paket), `data/`, `results/`, `web/`, `demo.py`, `tests/`.
