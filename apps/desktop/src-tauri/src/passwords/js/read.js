const groups = [];
for (const pw of AP.filled(null)) {
  const g = groups.find((x) => x.form === pw.form);
  if (g) g.fields.push(pw); else groups.push({ form: pw.form, fields: [pw] });
}
if (groups.length === 0) return '';
const pw = AP.pick(groups[0].fields);
const user = AP.usernameFor(pw);
return JSON.stringify({ u: user ? user.value : '', p: pw.value });
