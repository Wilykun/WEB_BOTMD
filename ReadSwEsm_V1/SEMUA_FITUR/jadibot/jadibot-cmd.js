// Normalisasi nomor WA untuk perintah jadibot: terima format
// +62..., 62..., 08..., atau dengan spasi/strip; hasil digit "628...".
// Mengembalikan '' bila tidak valid.
export function normalizeJadibotNumber(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  if (!digits.startsWith('62')) return '';
  if (digits.length < 10 || digits.length > 15) return '';
  return digits;
}
