// DELIVERY AREAS: the ONE list of areas, used by the storefront (GET /api/v1/areas), the checkout check, Register an
// order, Edit order, the Orders filter, the delivery sheet, Reports and the Excel export. Never copied into the client.
//
// Each area: key (slug, never changes: orders keep it), nameEn, nameAr, municipalityKey. Two things can be changed in
// Settings › Delivery areas and are stored in the settings document (areaSettings), not here:
//   enabled  default true   (switched off = gone from the storefront list)
//   fee      default = the store's delivery fee (Settings › Delivery fee), so nothing changes until you set one
// The free-delivery threshold applies to every area exactly as before. "other" is not an area: it is "My area is not
// listed" (the customer types the area; the store's delivery fee applies).
//
// The Arabic names are a draft to check (AUDIT_REPORT.md, "needs my decision").

export const MUNICIPALITIES = Object.freeze([
  { key: 'doha', nameEn: 'Doha', nameAr: 'الدوحة' },
  { key: 'al-rayyan', nameEn: 'Al Rayyan', nameAr: 'الريان' },
  { key: 'al-wakrah', nameEn: 'Al Wakrah', nameAr: 'الوكرة' },
  { key: 'al-daayen', nameEn: 'Al Daayen and Lusail', nameAr: 'الضعاين ولوسيل' },
  { key: 'umm-salal', nameEn: 'Umm Salal', nameAr: 'أم صلال' },
  { key: 'al-khor', nameEn: 'Al Khor and Al Thakhira', nameAr: 'الخور والذخيرة' },
  { key: 'al-shamal', nameEn: 'Al Shamal', nameAr: 'الشمال' },
  { key: 'al-shahaniya', nameEn: 'Al Shahaniya', nameAr: 'الشحانية' },
].map(Object.freeze))

const RAW = {
  doha: [
    ['al-sadd', 'Al Sadd', 'السد'], ['al-mansoura', 'Al Mansoura', 'المنصورة'], ['najma', 'Najma', 'نجمة'],
    ['umm-ghuwailina', 'Umm Ghuwailina', 'أم غويلينة'], ['al-hilal', 'Al Hilal', 'الهلال'], ['al-hilal-west', 'Al Hilal West', 'الهلال الغربي'],
    ['old-al-ghanim', 'Old Al Ghanim', 'الغانم القديم'], ['fereej-abdul-aziz', 'Fereej Abdul Aziz', 'فريج عبدالعزيز'],
    ['fereej-bin-mahmoud', 'Fereej Bin Mahmoud', 'فريج بن محمود'], ['fereej-kulaib', 'Fereej Kulaib', 'فريج كليب'],
    ['fereej-bin-omran', 'Fereej Bin Omran', 'فريج بن عمران'], ['al-mirqab', 'Al Mirqab', 'المرقاب'], ['rumeilah', 'Rumeilah', 'الرميلة'],
    ['doha-al-jadeeda', 'Doha Al Jadeeda', 'الدوحة الجديدة'], ['al-asmakh', 'Al Asmakh', 'الأصمخ'], ['musheireb', 'Musheireb', 'مشيرب'],
    ['bin-omran', 'Bin Omran', 'بن عمران'], ['al-muntazah', 'Al Muntazah', 'المنتزه'], ['al-nasr', 'Al Nasr', 'النصر'],
    ['al-dafna', 'Al Dafna', 'الدفنة'], ['west-bay', 'West Bay', 'الخليج الغربي'], ['west-bay-lagoon', 'West Bay Lagoon', 'لاجون الخليج الغربي'],
    ['onaiza', 'Onaiza', 'عنيزة'], ['al-qassar', 'Al Qassar', 'القصار'], ['diplomatic-area', 'Diplomatic Area', 'المنطقة الدبلوماسية'],
    ['corniche', 'Corniche', 'الكورنيش'], ['al-bidda', 'Al Bidda', 'البدع'], ['old-airport', 'Old Airport', 'المطار القديم'],
    ['al-messila', 'Al Messila', 'الميسلة'], ['abu-hamour', 'Abu Hamour', 'أبو هامور'], ['al-thumama', 'Al Thumama', 'الثمامة'],
    ['ain-khaled', 'Ain Khaled', 'عين خالد'], ['al-duhail', 'Al Duhail', 'الدحيل'], ['al-markhiya', 'Al Markhiya', 'المرخية'],
    ['al-gharrafa', 'Al Gharrafa', 'الغرافة'], ['al-maamoura', 'Al Maamoura', 'المعمورة'], ['al-soudan', 'Al Soudan', 'السودان'],
    ['the-pearl', 'The Pearl-Qatar', 'اللؤلؤة قطر'], ['gewan-island', 'Gewan Island', 'جزيرة جيوان'], ['industrial-area', 'Industrial Area', 'المنطقة الصناعية'],
  ],
  'al-rayyan': [
    ['al-rayyan', 'Al Rayyan', 'الريان'], ['new-al-rayyan', 'New Al Rayyan', 'الريان الجديد'], ['al-waab', 'Al Waab', 'الوعب'],
    ['al-aziziyah', 'Al Aziziyah', 'العزيزية'], ['al-luqta', 'Al Luqta', 'اللقطة'], ['al-sailiya', 'Al Sailiya', 'السيلية'],
    ['muaither', 'Muaither', 'معيذر'], ['izghawa', 'Izghawa', 'إزغوى'], ['al-shagub', 'Al Shagub', 'الشقب'], ['al-wajba', 'Al Wajba', 'الوجبة'],
    ['al-hitmi', 'Al Hitmi', 'الحتمي'], ['education-city', 'Education City', 'المدينة التعليمية'], ['aspire-zone', 'Aspire Zone', 'أسباير'],
    ['baaya', 'Baaya', 'بعاية'], ['umm-al-seneem', 'Umm Al Seneem', 'أم السنيم'], ['mekaines', 'Mekaines', 'مكينس'],
    ['al-rufaa', 'Al Rufaa', 'الرفاع'], ['bu-sidra', 'Bu Sidra', 'بو سدرة'],
  ],
  'al-wakrah': [
    ['al-wakrah', 'Al Wakrah', 'الوكرة'], ['al-wukair', 'Al Wukair', 'الوكير'], ['barwa-village', 'Barwa Village', 'قرية بروة'],
    ['barwa-al-baraha', 'Barwa Al Baraha', 'بروة البراحة'], ['mesaieed', 'Mesaieed', 'مسيعيد'], ['al-mashaf', 'Al Mashaf', 'المشاف'],
    ['ibn-dirham', 'Ibn Dirham', 'ابن درهم'],
  ],
  'al-daayen': [
    ['lusail', 'Lusail', 'لوسيل'], ['al-daayen', 'Al Daayen', 'الضعاين'], ['al-khisah', 'Al Khisah', 'الخيسة'],
    ['umm-qarn', 'Umm Qarn', 'أم قرن'], ['al-sakhama', 'Al Sakhama', 'السخامة'],
  ],
  'umm-salal': [
    ['umm-salal-mohammed', 'Umm Salal Mohammed', 'أم صلال محمد'], ['umm-salal-ali', 'Umm Salal Ali', 'أم صلال علي'],
    ['al-kharaitiyat', 'Al Kharaitiyat', 'الخرايطيات'], ['al-ebb', 'Al Ebb', 'العب'], ['umm-al-amad', 'Umm Al Amad', 'أم العمد'],
    ['al-kharsaah', 'Al Kharsaah', 'الخرسعة'],
  ],
  'al-khor': [
    ['al-khor', 'Al Khor', 'الخور'], ['al-thakhira', 'Al Thakhira', 'الذخيرة'], ['al-ghuwariyah', 'Al Ghuwariyah', 'الغويرية'],
    ['al-jeryan', 'Al Jeryan', 'الجريان'],
  ],
  'al-shamal': [
    ['madinat-ash-shamal', 'Madinat Ash Shamal', 'مدينة الشمال'], ['al-ruwais', 'Al Ruwais', 'الرويس'], ['al-zubarah', 'Al Zubarah', 'الزبارة'],
    ['fuwayrit', 'Fuwayrit', 'فويرط'], ['abu-dhalouf', 'Abu Dhalouf', 'أبو ظلوف'], ['al-jumail', 'Al Jumail', 'الجميل'],
  ],
  'al-shahaniya': [
    ['al-shahaniya', 'Al Shahaniya', 'الشحانية'], ['dukhan', 'Dukhan', 'دخان'], ['al-kharara', 'Al Kharara', 'الخرارة'],
    ['al-rakiyat', 'Al Rakiyat', 'الراكيات'],
  ],
}

export const AREAS = Object.freeze(Object.entries(RAW).flatMap(([municipalityKey, list]) =>
  list.map(([key, nameEn, nameAr]) => Object.freeze({ key, nameEn, nameAr, municipalityKey }))))

export const OTHER = 'other'
export const AREA_BY_KEY = new Map(AREAS.map((a) => [a.key, a]))
export const MUNICIPALITY_BY_KEY = new Map(MUNICIPALITIES.map((m) => [m.key, m]))
