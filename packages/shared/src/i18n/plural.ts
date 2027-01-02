const enPluralRules = new Intl.PluralRules("en-US");
const ruPluralRules = new Intl.PluralRules("ru-RU");

export function pluralEn(
  count: number,
  forms: { one: string; other: string },
): string {
  return enPluralRules.select(count) === "one" ? forms.one : forms.other;
}

export function pluralRu(
  count: number,
  forms: { one: string; few: string; many: string },
): string {
  const category = ruPluralRules.select(count);
  if (category === "one") {
    return forms.one;
  }
  if (category === "few") {
    return forms.few;
  }
  return forms.many;
}
