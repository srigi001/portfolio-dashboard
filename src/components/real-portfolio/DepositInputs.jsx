import React, { useState } from 'react';

export function OneTimeDepositInput({
  oneTimeDeposit,
  onSet,
  onRemove,
  formatCurrency,
}) {
  const [amount, setAmount] = useState(() =>
    oneTimeDeposit?.amount != null ? String(oneTimeDeposit.amount) : ''
  );
  const [date, setDate] = useState(oneTimeDeposit?.date || '');

  const parsedAmount = parseFloat(amount);
  const isValid = Boolean(amount && date && parsedAmount > 0);

  const handleSet = () => {
    if (!isValid) return;
    onSet({ date, amount: parsedAmount });
  };

  const handleRemove = () => {
    onRemove();
    setAmount('');
    setDate('');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') handleSet();
  };

  return (
    <div className="p-4 border-b border-gray-200">
      <h4 className="text-sm font-medium text-gray-700 mb-3">One-Time Deposit (Optional)</h4>

      <div className="mb-4 flex items-end gap-3">
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Amount ($)</label>
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="Enter deposit amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Deposit Date</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        {oneTimeDeposit ? (
          <>
            <button
              onClick={handleSet}
              className="px-4 py-2 bg-green-600 text-white text-sm rounded hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-green-500 disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={!isValid}
            >
              Update
            </button>
            <button
              onClick={handleRemove}
              className="px-4 py-2 bg-red-600 text-white text-sm rounded hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500"
            >
              Remove
            </button>
          </>
        ) : (
          <button
            onClick={handleSet}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={!isValid}
          >
            Add
          </button>
        )}
      </div>

      {oneTimeDeposit ? (
        <div className="mt-2 p-3 bg-green-50 border border-green-200 rounded">
          <div className="text-xs text-green-700">
            <div className="font-medium">Current One-Time Deposit:</div>
            <div className="mt-1">
              {formatCurrency
                ? formatCurrency(oneTimeDeposit.amount)
                : `$${oneTimeDeposit.amount.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`}{' '}
              on {oneTimeDeposit.date}
            </div>
            <div className="mt-1 text-gray-600 italic">
              (Will be applied on the 1st of the deposit month)
            </div>
          </div>
        </div>
      ) : (
        <p className="text-xs text-gray-500 italic">
          No one-time deposit configured. Add one above to include an additional lump sum deposit in the simulation.
        </p>
      )}
    </div>
  );
}

export function MonthlyDepositInput({
  monthlyDeposits,
  onAdd,
  onRemove,
  formatCurrency,
}) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const parsedAmount = parseFloat(amount);
  const isValid = Boolean(amount && date && parsedAmount > 0);

  const handleAdd = () => {
    if (!isValid) return;
    onAdd({
      id: Date.now().toString(),
      date,
      endDate: endDate || null,
      amount: parsedAmount,
    });
    setAmount('');
    setDate('');
    setEndDate('');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') handleAdd();
  };

  return (
    <div className="p-4 border-b border-gray-200">
      <h4 className="text-sm font-medium text-gray-700 mb-3">Monthly Deposits (Optional)</h4>

      <div className="mb-4 flex items-end gap-3">
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Amount ($)</label>
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="Enter monthly amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Start Date</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs text-gray-500 mb-1">Stop Date (Opt)</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full px-3 py-2 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <button
          onClick={handleAdd}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
          disabled={!isValid}
        >
          Add
        </button>
      </div>

      {monthlyDeposits && monthlyDeposits.length > 0 ? (
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Start Date</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Stop Date</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Monthly Amount ($)</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Action</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {monthlyDeposits.map((deposit) => (
                <tr key={deposit.id}>
                  <td className="px-3 py-2 text-sm text-gray-900">{deposit.date}</td>
                  <td className="px-3 py-2 text-sm text-gray-900">{deposit.endDate || 'Ongoing'}</td>
                  <td className="px-3 py-2 text-sm text-gray-900">
                    {formatCurrency(deposit.amount)}
                  </td>
                  <td className="px-3 py-2 text-sm">
                    <button
                      onClick={() => onRemove(deposit.id)}
                      className="text-red-600 hover:text-red-800 text-xs font-medium"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-gray-500 italic">
          No monthly deposits configured. Add one above to include recurring deposits in the simulation.
        </p>
      )}
    </div>
  );
}
