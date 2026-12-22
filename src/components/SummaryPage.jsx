import React, { useState, useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import dayjs from 'dayjs';

export default function SummaryPage({ portfolios }) {
  const [hiddenIds, setHiddenIds] = useState([]);
  const [showAfterTax, setShowAfterTax] = useState(true);

  const aggregated = useMemo(() => {
    const selected = portfolios.filter(
      (p) =>
        !hiddenIds.includes(p.id) &&
        p.simulationResult &&
        Array.isArray(p.simulationResult.months) &&
        p.simulationResult.months.length > 0
    );
    if (selected.length === 0) return null;

    // Align portfolios by actual calendar month (YYYY-MM) rather than raw array index
    const dateMap = new Map();

    selected.forEach((p) => {
      const sim = p.simulationResult;
      const start = sim.simulationStartDate
        ? dayjs(sim.simulationStartDate).startOf('month')
        : dayjs().startOf('month');
      const tax = p.isPension ? 0.35 : 0;

      const s10 = sim.percentile10 ?? sim.p10 ?? [];
      const s50 = sim.median ?? [];
      const s90 = sim.percentile90 ?? sim.p90 ?? [];

      sim.months.forEach((m, i) => {
        const key = start.add(m, 'month').format('YYYY-MM');
        if (!dateMap.has(key)) {
          dateMap.set(key, {
            p10: 0,
            p50: 0,
            p90: 0,
            p10_after: 0,
            p50_after: 0,
            p90_after: 0,
          });
        }
        const entry = dateMap.get(key);
        const v10 = s10[i] || 0;
        const v50 = s50[i] || 0;
        const v90 = s90[i] || 0;

        entry.p10 += v10;
        entry.p50 += v50;
        entry.p90 += v90;
        entry.p10_after += Math.round(v10 * (1 - tax));
        entry.p50_after += Math.round(v50 * (1 - tax));
        entry.p90_after += Math.round(v90 * (1 - tax));
      });
    });

    const sortedKeys = Array.from(dateMap.keys()).sort();
    const hasTax = selected.some((p) => p.isPension);

    return {
      dateKeys: sortedKeys,
      p10: sortedKeys.map((k) => dateMap.get(k).p10),
      p50: sortedKeys.map((k) => dateMap.get(k).p50),
      p90: sortedKeys.map((k) => dateMap.get(k).p90),
      p10_after: sortedKeys.map((k) => dateMap.get(k).p10_after),
      p50_after: sortedKeys.map((k) => dateMap.get(k).p50_after),
      p90_after: sortedKeys.map((k) => dateMap.get(k).p90_after),
      hasTax,
    };
  }, [hiddenIds, portfolios]);

  const formatCurrency = (v) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'ILS',
      maximumFractionDigits: 0,
    }).format(v);

  const option = useMemo(() => {
    if (!aggregated) return {};

    const { dateKeys, p10, p50, p90, p10_after, p50_after, p90_after, hasTax } =
      aggregated;

    const useAfterTax = hasTax && showAfterTax;
    const active10 = useAfterTax ? p10_after : p10;
    const active50 = useAfterTax ? p50_after : p50;
    const active90 = useAfterTax ? p90_after : p90;

    return {
      title: {
        text: `Monte Carlo Summary Projection${useAfterTax ? ' (After Tax)' : ''}`,
        left: 'center',
        top: 20,
        textStyle: { color: '#1f2937' },
      },
      tooltip: {
        trigger: 'axis',
        formatter: (params) => {
          const idx = params[0]?.dataIndex || 0;
          const date = dayjs(`${dateKeys[idx]}-01`);
          const startDate = dayjs(`${dateKeys[0]}-01`);
          const offset = date.diff(startDate, 'month');
          const yrs = Math.floor(offset / 12);
          const mos = offset % 12;

          const titleParts = [];
          if (yrs > 0) titleParts.push(`${yrs} Year${yrs !== 1 ? 's' : ''}`);
          if (mos > 0) titleParts.push(`${mos} Month${mos !== 1 ? 's' : ''}`);
          const relativeTime = titleParts.join(' ') || 'Start';
          const titleDate = date.format('MMM YYYY');

          let s = `<strong>${relativeTime}</strong> (${titleDate})<br/>`;

          const formatIls = (v) =>
            `${Math.round(v).toLocaleString('en-US', {
              maximumFractionDigits: 0,
            })}₪`;

          const order = [
            { current: '50th PCT', new: 'Median' },
            { current: '10th PCT', new: '10th' },
            { current: '90th PCT', new: '90th' },
          ];

          order.forEach(({ current, new: newLabel }) => {
            const p = params.find((pt) => pt.seriesName === current);
            if (!p) return;

            const total = p.data;
            const monthly = (total * 0.04) / 12;

            const formattedMonthly = formatIls(monthly);
            const formattedTotal = formatIls(total);

            if (newLabel === 'Median') {
              s += `${p.marker} ${newLabel}: <strong>${formattedMonthly} safe monthly</strong> (${formattedTotal} total)<br/>`;
            } else {
              s += `${p.marker} ${newLabel}: ${formattedMonthly} safe monthly (${formattedTotal} total)<br/>`;
            }
          });

          return s;
        },
      },
      grid: {
        left: '3%',
        right: '4%',
        bottom: '3%',
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        data: dateKeys.map((k) => dayjs(`${k}-01`).format('MMM YYYY')),
      },
      yAxis: {
        type: 'value',
        axisLabel: {
          formatter: (v) => formatCurrency(v),
        },
      },
      series: [
        {
          name: '10th PCT',
          data: active10,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: '#10b981' },
        },
        {
          name: '50th PCT',
          data: active50,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: '#3b82f6', width: 2 },
        },
        {
          name: '90th PCT',
          data: active90,
          type: 'line',
          showSymbol: false,
          lineStyle: { color: '#ef4444' },
        },
      ],
    };
  }, [aggregated, showAfterTax]);

  return (
    <div className="w-full h-full flex flex-col p-8">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Summary</h1>
        {aggregated?.hasTax && (
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showAfterTax}
              onChange={(e) => setShowAfterTax(e.target.checked)}
              className="h-4 w-4 text-blue-600 rounded"
            />
            <span>Show After-Tax (35% Pension Tax)</span>
          </label>
        )}
      </div>

      {portfolios.length === 0 ? (
        <div className="text-gray-500">No portfolios available yet.</div>
      ) : (
        <div className="flex flex-col flex-grow">
          <div className="mb-6 space-y-2">
            {portfolios.map((p) => (
              <label
                key={p.id}
                className="flex items-center gap-3 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={!hiddenIds.includes(p.id)}
                  onChange={() =>
                    setHiddenIds((prev) =>
                      prev.includes(p.id)
                        ? prev.filter((id) => id !== p.id)
                        : [...prev, p.id]
                    )
                  }
                  className="form-checkbox h-4 w-4 text-blue-600"
                />
                <span className="text-gray-700">{p.name}</span>
              </label>
            ))}
          </div>
          <div className="flex-grow min-h-0">
            <ReactECharts
              option={option}
              style={{ height: '100%', minHeight: '500px' }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
