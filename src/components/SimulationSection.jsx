import React, { useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import dayjs from 'dayjs';
import { Card } from './ui/Card';
import { Button } from './ui/Button';

export default function SimulationSection({
  existingResult,
  isPension,
  loading,
  error,
  onRun,
}) {
  const taxRate = isPension ? 0.35 : 0;

  const option = useMemo(() => {
    if (!existingResult) return null;
    const { simulationStartDate, months, median, percentile10, percentile90 } =
      existingResult;

    const start = simulationStartDate
      ? dayjs(simulationStartDate).startOf('month')
      : dayjs().startOf('month');

    const labels = months.map((m) => start.add(m, 'month').format('MMM YYYY'));
    const order = ['Median', '10th PCT', '90th PCT'];

    return {
      toolbox: {
        feature: { dataZoom: { yAxisIndex: false }, restore: {}, saveAsImage: {} },
      },
      dataZoom: [
        { type: 'slider', start: 0, end: 100 },
        { type: 'inside', start: 0, end: 100 },
      ],
      xAxis: { type: 'category', data: labels, axisPointer: { type: 'shadow' } },
      yAxis: {
        type: 'value',
        axisLabel: { formatter: (v) => `₪${v.toLocaleString()}` },
      },
      tooltip: {
        trigger: 'axis',
        formatter: (params) => {
          const idx = params[0]?.dataIndex ?? 0;
          const offset = months[idx];
          const yrs = Math.floor(offset / 12);
          const mos = offset % 12;
          const label = labels[idx];

          let s = `<strong>${yrs} Years${mos ? ` ${mos} Months` : ''} (${label})</strong><br/>`;

          order.forEach((seriesName) => {
            const p = params.find((pt) => pt.seriesName === seriesName);
            if (!p) return;
            const total = p.data;
            const afterTax = Math.round(total * (1 - taxRate));
            const monthly = Math.round((afterTax * 0.04) / 12);

            let line = `${p.marker} <strong>${seriesName}:</strong> ₪${monthly.toLocaleString()} safe monthly (₪${total.toLocaleString()}`;
            if (taxRate > 0) {
              line += ` / ₪${afterTax.toLocaleString()} after tax`;
            }
            line += `)`;

            s += `${line}<br/>`;
          });

          return s;
        },
      },
      series: [
        { name: '10th PCT', data: percentile10, type: 'line', showSymbol: true },
        { name: 'Median', data: median, type: 'line', showSymbol: true },
        { name: '90th PCT', data: percentile90, type: 'line', showSymbol: true },
      ],
    };
  }, [existingResult, taxRate]);

  return (
    <Card>
      <h2 className="text-lg font-semibold mb-4">Simulation</h2>
      <Button onClick={onRun} disabled={loading}>
        {loading ? 'Running...' : 'Run Simulation'}
      </Button>
      {error && (
        <div className="mt-3 p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded">
          {error}
        </div>
      )}
      {option && <ReactECharts option={option} style={{ height: '400px' }} />}
    </Card>
  );
}
