// Field IDs match the CE import format. Values stay strings to preserve precision.
const sections = [
  ['性能指标', [
    ['ce_pct', '库仑效率', '%'], ['ce_definition', 'CE 定义'], ['cycle_index', '循环序号或区间'],
    ['cycles_averaged', '平均圈数', '圈'], ['ce_metric_type', 'CE 测试类型'],
    ['ce_statistic_type', '统计类型'], ['source', '来源类型'],
  ]],
  ['电解液组成', [['recipe', '原文配方或代号']]],
  ['实验条件', [
    ['cell_type', '电池体系'], ['method', '测试方法'], ['temperature_C', '温度', '°C'],
    ['current_density_mA_cm2', '电流密度', 'mA cm⁻²'], ['areal_capacity_mAh_cm2', '面容量', 'mAh cm⁻²'],
    ['c_rate', '倍率', 'C'], ['voltage_lower_V', '电压下限', 'V'], ['voltage_upper_V', '电压上限', 'V'],
    ['anode_composition', '负极组成'], ['cathode_composition', '正极组成'],
  ]],
];
const component = [
  ['name_reported', '组分名称'], ['role_reported', '角色'], ['full_name', '全称'],
  ['concentration_mol_L', '摩尔浓度', 'mol/L'], ['concentration_wt_pct', '质量百分数', 'wt%'],
  ['concentration_vol_pct', '体积百分数', 'vol%'], ['concentration_reported_raw', '用量原文'],
  ['ratio_reported_raw', '配比原文'],
];

export function setupInputs(container, existing, more) {
  const used = new Set(existing?.fields.map(field => field.id));
  container.replaceChildren();
  function section(name, specs, prefix = '') {
    const box = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = name;
    box.append(legend);
    for (const [key, title, unit = ''] of specs) {
      const id = prefix + key;
      if (used.has(id)) continue;
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.name = id;
      input.dataset.title = title;
      input.dataset.unit = unit;
      input.required = !existing && id === 'ce_pct';
      label.append([title, unit].filter(Boolean).join(' · '), input);
      box.append(label);
    }
    if (box.children.length > 1) container.append(box);
  }
  for (const [name, specs] of sections) section(name, specs);
  let count = 0;
  const add = () => {
    count++;
    section('电解液组成 · ' + count, component, 'c' + count + '_');
  };
  const indices = [...used].map(id => Number(/^c(\d+)_/.exec(id)?.[1])).filter(n => n > 0 && n <= 100);
  const max = Math.max(1, ...indices);
  while (count < max) add();
  more.onclick = add;
}

export function appendInputs(data, existing, container) {
  const next = structuredClone(data);
  let target = existing && (next.formulations?.find(f => f.id === existing.id) ?? (!next.formulations && next));
  if (!existing) {
    if (!next.formulations) {
      next.formulations = [{ id: next.id, name: next.label, groups: next.groups, legacyReviewIds: true }];
      delete next.groups;
    }
    let n = next.formulations.length + 1;
    while (next.formulations.some(f => f.id === 'CE-' + n)) n++;
    const name = container.querySelector('[name=recipe]').value.trim();
    target = { id: 'CE-' + n, name: 'CE-' + n + (name ? ' · ' + name : ''), groups: [] };
    next.formulations.push(target);
  }
  let first;
  for (const box of container.querySelectorAll('fieldset')) {
    const name = box.querySelector('legend').textContent;
    for (const input of box.querySelectorAll('input')) {
      const value = input.value.trim();
      if (!value) continue;
      const id = input.name;
      if (target.groups.some(g => g.fields.some(f => f.id === id))) throw new Error('字段已存在，请刷新。');
      let group = target.groups.find(g => g.name === name);
      if (!group) {
        group = { name, fields: [] };
        target.groups.push(group);
      }
      group.fields.push({ id, name: input.dataset.title, unit: input.dataset.unit, value, manual: true });
      first ??= id;
    }
  }
  if (!first || (!existing && !target.groups.some(g => g.fields.some(f => f.id === 'ce_pct')))) {
    throw new Error(existing ? '请至少填写一个新字段。' : '请填写 CE。');
  }
  delete next.no_ce;
  return { next, targetId: target.id, first };
}

// Only bibliographic metadata can enter a blind document, never candidate groups.
export function blindDocument(filename, metadata) {
  const label = filename.replace(/\.pdf$/i, '');
  const title = metadata?.title?.trim() || label;
  const doi = metadata?.doi?.trim();
  return { id: 'blind-' + (doi || label), label, filename, title, doi,
    extraction_method: 'manual', blind: true, formulations: [] };
}
