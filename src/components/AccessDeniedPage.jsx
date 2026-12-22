import React from 'react';
import { LogOut } from 'lucide-react';

export default function AccessDeniedPage({ userEmail, onLogout }) {
  return (
    <div className="max-w-md mx-auto mt-16 bg-white border border-red-200 rounded-xl shadow-sm p-6 text-center">
      <div className="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4">
        <svg className="w-6 h-6" viewBox="0 0 20 20" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
            clipRule="evenodd"
          />
        </svg>
      </div>
      <h2 className="text-lg font-bold text-slate-900 mb-2">Access Denied</h2>
      <p className="text-sm text-slate-600 mb-6">
        {userEmail
          ? `The account ${userEmail} does not have permission to view this portfolio.`
          : 'This dashboard is only accessible to the portfolio owner.'}
      </p>
      {onLogout && (
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out & Switch Account</span>
        </button>
      )}
    </div>
  );
}