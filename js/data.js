/* =========================================================
   DuayChai Station POS: shop data
   Edit the menu, staff and option prices here.
   Prices are in kip (₭) and already include 10% VAT.
   ========================================================= */

/* These are the starting values. Once the owner saves anything in
   ຈັດການ → ຕັ້ງຄ່າ (Manage → Settings), the saved copy on the iPad is used instead. */
const SHOP = {
  name: 'DuayChai Station',
  address: '',            // printed on the receipt
  phone: '',              // printed on the receipt
  footer: 'ຂອບໃຈທີ່ອຸດໜູນ · Thank you',
  paper: 80,              // receipt width in mm: 58 or 80
  autoPrint: false,       // print the receipt automatically after each payment
  menuLook: 'art',        // drinks without the shop's own photo: 'art' (drawn) or 'photo' (stock photos)
  slipRequired: true,     // LaoQR: a photo of the customer's transfer slip is needed before confirming
  lockAfter: 60,          // seconds away from the app before the PIN is asked again (0 = straight away)
  vatRate: 0.10           // prices include VAT; the order panel shows the VAT part
};

/* Staff on the log-in screen. role 'owner' can see reports and change settings.
   Everyone starts with PIN 123456: the owner must change them in Settings. */
const STAFF = [
  { id: 'poy',  name: 'ພອຍ',  pin: '123456', role: 'owner' },
  { id: 'noy',  name: 'ນ້ອຍ', pin: '123456', role: 'staff' },
  { id: 'kham', name: 'ຄຳລາ', pin: '123456', role: 'staff' }
];

/* Menu categories (the first one shows everything). */
const CATEGORIES = [
  { id: 'all',      name: 'ທັງໝົດ' },
  { id: 'espresso', name: 'Coffee' },
  { id: 'slowbar',  name: 'ສະໂລວ໌ບາ' },
  { id: 'tea',      name: 'Tea' },
  { id: 'special',  name: 'ເມນູພິເສດ' }
];

/* Option groups. "add" is the extra cost in kip. The first choice is the default.
   The shop sells one cup size (16 oz), so no drink offers "size"; the group stays for the owner. */
const OPTIONS = {
  temp:  { label: 'ອຸນຫະພູມ', choices: [
           { id: 'hot',   name: 'ຮ້ອນ',  add: 0 },
           { id: 'iced',  name: 'ເຢັນ',  add: 5000 },
           { id: 'blend', name: 'ປັ່ນ',  add: 10000 } ] },
  size:  { label: 'ຂະໜາດ', choices: [
           { id: 'S', name: 'S · 8oz',  short: 'S', add: 0 },
           { id: 'M', name: 'M · 12oz', short: 'M', add: 5000 },
           { id: 'L', name: 'L · 16oz', short: 'L', add: 10000 } ] },
  sweet: { label: 'ຄວາມຫວານ', defaultIndex: 2, choices: [
           { id: '0',   name: '0%',   add: 0 },
           { id: '25',  name: '25%',  add: 0 },
           { id: '50',  name: '50%',  add: 0 },
           { id: '100', name: '100%', add: 0 } ] },
  milk:  { label: 'ນົມ', choices: [
           { id: 'fresh',   name: 'ນົມສົດ',          add: 0 },
           { id: 'oat',     name: 'ນົມໂອ໊ດ',         add: 10000 },
           { id: 'almond',  name: 'ນົມອັນມອນ',       add: 10000 },
           { id: 'lactose', name: 'ນົມບໍ່ມີແລັກໂຕສ', add: 5000 } ] }
};
const SHOT = { label: 'ເພີ່ມຊັອດ', price: 8000, max: 3 };

/* Drinks. opts = which option groups the drink offers; shot = extra espresso shots allowed. */
const MENU = [
  { id: 'espresso',   cat: 'espresso', name: 'ເອັສເປຣັສໂຊ', desc: 'ດັບເບິນຊັອດ, ເບລນຂອງຮ້ານ',  price: 20000, opts: ['temp', 'sweet'], shot: true },
  { id: 'americano',  cat: 'espresso', name: 'ອາເມລິກາໂນ',  desc: 'ເອັສເປຣັສໂຊ, ນ້ຳຮ້ອນ',      price: 25000, opts: ['temp', 'sweet'], shot: true },
  { id: 'latte',      cat: 'espresso', name: 'ລາເຕ້',        desc: 'ເອັສເປຣັສໂຊ, ນົມສົດ',       price: 30000, opts: ['temp', 'sweet', 'milk'], shot: true },
  { id: 'cappuccino', cat: 'espresso', name: 'ຄາປູຊິໂນ',     desc: 'ນົມ ແລະ ຟອງນົມເທົ່າກັນ',     price: 30000, opts: ['temp', 'sweet', 'milk'], shot: true },
  { id: 'flatwhite',  cat: 'espresso', name: 'ແຟລັດໄວທ໌',    desc: 'ຣິສເຕຣັດໂຕ, ນົມນຸ້ມ',        price: 32000, opts: ['temp', 'sweet', 'milk'], shot: true },
  { id: 'mocha',      cat: 'espresso', name: 'ມອກຄ່າ',        desc: 'ເອັສເປຣັສໂຊ, ໂກໂກ້, ນົມ',   price: 35000, opts: ['temp', 'sweet', 'milk'], shot: true },
  { id: 'drip',       cat: 'slowbar',  name: 'ກາເຟດຣິບ',     desc: 'ພູພຽງບໍລະເວນ',              price: 40000, opts: ['temp', 'sweet'] },
  { id: 'coldbrew',   cat: 'slowbar',  name: 'ໂຄລດບຣູ',      desc: 'ສະກັດເຢັນ 18 ຊົ່ວໂມງ',       price: 35000, opts: ['sweet'] },
  { id: 'dirty',      cat: 'slowbar',  name: 'ເດີຕີ້',         desc: 'ຣິສເຕຣັດໂຕ ເທໃສ່ນົມເຢັນ',   price: 35000, opts: ['sweet', 'milk'], shot: true },
  // Tea and specials: sample items (the guide shows ຊານົມ; add your real ones here)
  { id: 'milktea',    cat: 'tea',      name: 'ຊານົມ',        desc: 'ຊາແດງ, ນົມສົດ',             price: 22000, opts: ['temp', 'sweet', 'milk'] },
  { id: 'matcha',     cat: 'tea',      name: 'ຊາຂຽວນົມ',     desc: 'ມັດຊະ, ນົມສົດ',             price: 28000, opts: ['temp', 'sweet', 'milk'] },
  { id: 'lemontea',   cat: 'tea',      name: 'ຊາມະນາວ',      desc: 'ຊາດຳ, ມະນາວສົດ',            price: 20000, opts: ['temp', 'sweet'] },
  { id: 'coconut',    cat: 'special',  name: 'ກາເຟມະພ້າວ',   desc: 'ເອັສເປຣັສໂຊ, ນ້ຳມະພ້າວ',     price: 38000, opts: ['sweet'], shot: true },
  { id: 'cocoa',      cat: 'special',  name: 'ໂກໂກ້',          desc: 'ໂກໂກ້ເຂັ້ມ, ນົມສົດ',          price: 30000, opts: ['temp', 'sweet', 'milk'] }
];

/* Default drink photos (free Unsplash photos, see assets/menu/CREDITS.md).
   A photo the owner sets in Manage → Menu replaces these. */
const MENU_PHOTOS = {
  espresso: 'assets/menu/espresso.jpg?v=2', latte: 'assets/menu/latte.jpg?v=2', americano: 'assets/menu/americano.jpg?v=2', cappuccino: 'assets/menu/cappuccino.jpg?v=2',
  flatwhite: 'assets/menu/flatwhite.jpg?v=2', mocha: 'assets/menu/mocha.jpg?v=2', drip: 'assets/menu/drip.jpg?v=2',
  coldbrew: 'assets/menu/coldbrew.jpg?v=2', dirty: 'assets/menu/dirty.jpg?v=2', milktea: 'assets/menu/milktea.jpg?v=2',
  matcha: 'assets/menu/matcha.jpg?v=2', lemontea: 'assets/menu/lemontea.jpg?v=2', coconut: 'assets/menu/coconut.jpg?v=2',
  cocoa: 'assets/menu/cocoa.jpg?v=2'
};
