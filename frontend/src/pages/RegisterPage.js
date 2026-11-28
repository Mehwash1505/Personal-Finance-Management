import React, { useState, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { motion } from 'framer-motion';
import Message from '../components/Message';
import AuthContext from '../context/AuthContext';
import API_BASE_URL from '../config/api';
import toast from 'react-hot-toast';
import Loader from '../components/Loader'; // <-- 1. Import Loader

const RegisterPage = () => {
  const [isSubmitting, setIsSubmitting] = useState(false); // <-- 2. Add isSubmitting state
  const [formData, setFormData] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const { login } = useContext(AuthContext);
  const { name, email, password } = formData;
  const navigate = useNavigate();

  const onChange = (e) => setFormData({ ...formData, [e.target.name]: e.target.value });

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setIsSubmitting(true); // <-- 3. Set loading to true
    try {
      const response = await axios.post(`${API_BASE_URL}/api/users/register`, { name, email, password });
      if (response.data) {
        login(response.data);
        toast.success('Account created successfully!');
        navigate('/dashboard');
      }
    } catch (err) {
      const message = err.response?.data?.message || 'Something went wrong';
      setError(message);
      toast.error(message);
      setIsSubmitting(false); // <-- 4. On error, hide loader
    }
  };

  return (
    <div className="flex items-center justify-center min-h-[80vh]">
      {/* --- 5. Conditional Rendering --- */}
      {isSubmitting ? (
        <Loader />
      ) : (
        <motion.div 
          className="w-full max-w-md p-8 space-y-6 bg-surface/80 backdrop-blur-xl border border-border rounded-xl shadow-2xl"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <h1 className="text-3xl font-bold text-center text-text-light">Create an Account</h1>
          {error && <Message>{error}</Message>}
          <form onSubmit={onSubmit} className="space-y-6">
            <div>
              <label className="block mb-2 text-sm font-medium text-text-muted">Name</label>
              <input
                type="text" name="name" value={name} onChange={onChange}
                className="w-full bg-slate-900/90 text-slate-100 placeholder-slate-400 border border-slate-700 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                required
              />
            </div>
            <div>
              <label className="block mb-2 text-sm font-medium text-text-muted">Email</label>
              <input
                type="email" name="email" value={email} onChange={onChange}
                className="w-full bg-slate-900/90 text-slate-100 placeholder-slate-400 border border-slate-700 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                required
              />
            </div>
            <div>
              <label className="block mb-2 text-sm font-medium text-text-muted">Password</label>
              <input
                type="password" name="password" value={password} onChange={onChange}
                className="w-full bg-slate-900/90 text-slate-100 placeholder-slate-400 border border-slate-700 rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                required
              />
            </div>
            <button type="submit" className="w-full py-3 px-4 bg-primary text-white font-bold rounded-lg hover:bg-primary-hover transition-colors shadow-lg shadow-blue-500/20">
              Register
            </button>
          </form>
        </motion.div>
      )}
    </div>
  );
};

export default RegisterPage;