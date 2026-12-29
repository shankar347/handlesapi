const norm = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const featureLabel = (feature) => String(feature?.label || '').trim();

const isOn = (feature) => feature && feature.enabled !== false && featureLabel(feature);

const hasLabel = (tier, label, enabled) =>
  (tier.features || []).some(
    (feature) =>
      (enabled ? isOn(feature) : feature.enabled === false) &&
      norm(feature.label) === norm(label),
  );

const planIncludesFeature = (tier, label, sortedTiers) => {
  if (!tier || !label) return false;
  if (hasLabel(tier, label, false)) return false;
  if (hasLabel(tier, label, true)) return true;
  const order = Number(tier.displayOrder) || 0;
  return (sortedTiers || []).some(
    (other) =>
      other !== tier &&
      (Number(other.displayOrder) || 0) < order &&
      planIncludesFeature(other, label, sortedTiers),
  );
};

const buildComparison = (tiers = []) => {
  const sorted = [...tiers].sort(
    (a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0),
  );
  const rows = [];
  const seen = new Set();
  sorted.forEach((tier) => {
    (tier.features || []).forEach((feature) => {
      if (!isOn(feature)) return;
      const label = featureLabel(feature);
      const id = norm(label);
      if (!id || seen.has(id)) return;
      seen.add(id);
      const levels = {};
      sorted.forEach((other) => {
        levels[other.id] = planIncludesFeature(other, label, sorted);
      });
      rows.push({
        id: feature.key || id,
        label,
        detail: feature.description || '',
        levels,
      });
    });
  });
  return rows;
};

module.exports = { buildComparison, planIncludesFeature };
