import React, { useState, useEffect, useContext } from 'react';
import axios from 'axios';
import AuthContext from '../context/AuthContext';
import API_BASE_URL from '../config/api';
import { motion } from 'framer-motion';

const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const getTone = (score) => {
  if (score > 80) {
    return { stroke: '#10B981', text: 'text-secondary', badge: 'bg-secondary/10 text-secondary border-secondary/30', label: 'Excellent' };
  }
  if (score > 50) {
    return { stroke: '#FACC15', text: 'text-yellow-400', badge: 'bg-yellow-400/10 text-yellow-400 border-yellow-400/30', label: 'Good' };
  }
  return { stroke: '#EF4444', text: 'text-danger', badge: 'bg-danger/10 text-danger border-danger/30', label: 'Needs attention' };
};

const FinancialHealthScore = ({ rangeKey = 'all' }) => {
  const [score, setScore] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const { user } = useContext(AuthContext);

  useEffect(() => {
    let cancelled = false;

    const fetchScore = async () => {
      if (!user) return;
      setIsLoading(true);
      const config = {
        headers: { Authorization: `Bearer ${user.token}` },
        params: { range: rangeKey },
      };
      try {
        const res = await axios.get(`${API_BASE_URL}/api/plaid/health-score`, config);
        if (!cancelled) setScore(res.data.score);
      } catch (error) {
        if (!cancelled) setScore(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    fetchScore();

    return () => {
      cancelled = true;
    };
  }, [user, rangeKey]);

  if (isLoading) return <div className="text-center text-text-muted">Calculating score...</div>;
  if (score === null || score === undefined) {
    return <div className="text-center text-text-muted">Score unavailable right now. Try again shortly.</div>;
  }

  const clamped = Math.min(Math.max(Number(score) || 0, 0), 100);
  const tone = getTone(clamped);
  const dashOffset = RING_CIRCUMFERENCE * (1 - clamped / 100);

  return (
    <div className="flex flex-col items-center text-center">
      <h3 className="text-lg font-semibold text-text-light mb-4">Financial Health Score</h3>

      <div className="relative h-40 w-40">
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
          <circle cx="60" cy="60" r={RING_RADIUS} fill="none" strokeWidth="10" className="stroke-border" />
          <motion.circle
            cx="60"
            cy="60"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="10"
            strokeLinecap="round"
            stroke={tone.stroke}
            strokeDasharray={RING_CIRCUMFERENCE}
            initial={{ strokeDashoffset: RING_CIRCUMFERENCE }}
            animate={{ strokeDashoffset: dashOffset }}
            transition={{ duration: 1, ease: 'easeOut' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <motion.span
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
            className={`text-4xl font-extrabold ${tone.text}`}
          >
            {score}
          </motion.span>
          <span className="text-xs text-text-muted">out of 100</span>
        </div>
      </div>

      <span className={`mt-4 inline-block rounded-full border px-3 py-1 text-xs font-semibold ${tone.badge}`}>
        {tone.label}
      </span>
    </div>
  );
};

export default FinancialHealthScore;
