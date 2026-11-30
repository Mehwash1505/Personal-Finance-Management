import React, { useState, useEffect, useContext } from 'react';
import axios from 'axios';
import AuthContext from '../context/AuthContext';
import API_BASE_URL from '../config/api';
import { formatCurrency } from '../utils/currency';

const NetWorth = ({ bankStatus }) => {
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(bankStatus === 'available');
  const { user } = useContext(AuthContext);

  useEffect(() => {
    if (bankStatus !== 'available') {
      setData(null);
      return undefined;
    }

    let cancelled = false;

    const fetchNetWorth = async () => {
      if (!user) return;
      setIsLoading(true);
      const config = { headers: { Authorization: `Bearer ${user.token}` } };
      try {
        const res = await axios.get(`${API_BASE_URL}/api/plaid/net-worth`, config);
        if (!cancelled) setData(res.data);
      } catch (error) {
        if (!cancelled) setData(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchNetWorth();

    return () => {
      cancelled = true;
    };
  }, [user, bankStatus]);

  if (bankStatus === 'unavailable') {
    return (
      <div>
        <h3 className="text-lg font-semibold text-text-light mb-4">Net Worth</h3>
        <p className="text-sm text-text-muted">Bank balances are unavailable right now.</p>
      </div>
    );
  }

  if (bankStatus !== 'available') {
    return (
      <div>
        <h3 className="text-lg font-semibold text-text-light mb-4">Net Worth</h3>
        <p className="text-sm text-text-muted">Link a bank account to calculate your net worth.</p>
      </div>
    );
  }

  if (isLoading) {
    return <div className="text-text-muted">Loading Net Worth...</div>;
  }

  return (
    <div>
      <h3 className="text-lg font-semibold text-text-light mb-4">Net Worth</h3>
      {data ? (
        <div className="space-y-4">
          <p className="text-4xl font-bold text-text-light">{formatCurrency(data.netWorth)}</p>
          <div className="flex justify-between text-sm">
            <div className="text-text-muted">
              Assets
              <p className="font-semibold text-secondary">{formatCurrency(data.assets)}</p>
            </div>
            <div className="text-text-muted text-right">
              Liabilities
              <p className="font-semibold text-danger">{formatCurrency(data.liabilities)}</p>
            </div>
          </div>
        </div>
      ) : (
        <p className="text-sm text-text-muted">Net worth is unavailable right now.</p>
      )}
    </div>
  );
};

export default NetWorth;