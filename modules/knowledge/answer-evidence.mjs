// A model may abstain without inventing a citation to an unrelated source.
// Only this exact response bypasses the numbered-citation requirement.
export const noEvidenceAnswer = locale => locale === 'ja'
  ? '閲覧できる資料に十分な根拠が見つかりませんでした。資料を追加するか、担当者にお問い合わせください。'
  : '当前可访问的资料中没有找到足够依据。请补充资料或联系对应负责人。';
