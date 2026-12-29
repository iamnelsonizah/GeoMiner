import benchmark from './benchmark.json';

export default benchmark;
export const mean = (set: string, v: 'v1' | 'v2') => {
  const rows = benchmark.sites.filter((s) => s.set === set);
  return rows.reduce((t, s) => t + s[v], 0) / rows.length;
};
