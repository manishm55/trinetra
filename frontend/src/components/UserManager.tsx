import React, { useState, useEffect } from 'react';
import { X, UserPlus, Trash2, Shield, User as UserIcon, AlertCircle, Check } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiUrl } from '../utils/api';

interface User {
    id: number;
    username: string;
    email: string;
    role: 'admin' | 'user';
    created_at: number;
}

interface UserManagerProps {
    isOpen: boolean;
    onClose: () => void;
}

const UserManager: React.FC<UserManagerProps> = ({ isOpen, onClose }) => {
    const { token, user: currentUser } = useAuth();
    const [users, setUsers] = useState<User[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    // New User / Edit User Form State
    const [formData, setFormData] = useState({
        username: '',
        password: '',
        email: '',
        role: 'user' as 'admin' | 'user'
    });
    const [isEditing, setIsEditing] = useState<number | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    useEffect(() => {
        if (isOpen && token) {
            fetchUsers();
        }
    }, [isOpen, token]);

    const fetchUsers = async () => {
        setIsLoading(true);
        try {
            const res = await fetch(apiUrl('/api/users'), {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (!res.ok) throw new Error('Failed to fetch users');

            const data = await res.json();
            setUsers(data);
        } catch (err: any) {
            setError(err.message || 'Error loading users');
        } finally {
            setIsLoading(false);
        }
    };

    const handleEditClick = (user: User) => {
        setIsEditing(user.id);
        setFormData({
            username: user.username,
            password: '', // Don't show password
            email: user.email,
            role: user.role
        });
        setError('');
        setSuccess('');
    };

    const handleCancelEdit = () => {
        setIsEditing(null);
        setFormData({ username: '', password: '', email: '', role: 'user' });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setSuccess('');
        setIsSubmitting(true);

        const url = isEditing
            ? apiUrl(`/api/users/${isEditing}`)
            : apiUrl('/api/auth/register');

        const method = isEditing ? 'PUT' : 'POST';

        try {
            const res = await fetch(url, {
                method,
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(formData)
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.message || data.error || `Failed to ${isEditing ? 'update' : 'create'} user`);
            }

            setSuccess(`User ${formData.username} ${isEditing ? 'updated' : 'created'} successfully`);
            setFormData({ username: '', password: '', email: '', role: 'user' });
            setIsEditing(null);
            fetchUsers();
        } catch (err: any) {
            setError(err.message || `Error ${isEditing ? 'updating' : 'creating'} user`);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDeleteUser = async (userId: number) => {
        if (!confirm('Are you sure you want to delete this user?')) return;

        try {
            const res = await fetch(apiUrl(`/api/users/${userId}`), {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (!res.ok) throw new Error('Failed to delete user');

            setSuccess('User deleted successfully');
            fetchUsers();
        } catch (err: any) {
            setError(err.message || 'Error deleting user');
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
            <div className="bg-[#0a0a0c] border border-white/10 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden relative">
                {/* Background Gradients */}
                <div className="absolute top-0 right-0 w-[300px] h-[300px] bg-blue-600/5 rounded-full blur-[100px] pointer-events-none" />
                <div className="absolute bottom-0 left-0 w-[300px] h-[300px] bg-violet-600/5 rounded-full blur-[100px] pointer-events-none" />

                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-white/10 relative z-10 glass-panel">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-blue-500/10 rounded-lg">
                            <Shield className="text-blue-400" size={24} />
                        </div>
                        <div>
                            <h2 className="text-xl font-bold text-white">Operator Management</h2>
                            <p className="text-xs text-gray-400 font-mono">ADMINISTRATIVE ACCESS REQUIRED</p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 hover:bg-white/10 rounded-lg transition-colors"
                    >
                        <X className="text-gray-400 hover:text-white" size={20} />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-auto p-6 grid grid-cols-1 lg:grid-cols-3 gap-6 relative z-10">

                    {/* User List Column */}
                    <div className="lg:col-span-2 space-y-4">
                        <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider mb-4">Active Operators</h3>

                        {isLoading ? (
                            <div className="flex justify-center p-8">
                                <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {users.map(u => (
                                    <div key={u.id} className={`group flex items-center justify-between p-4 bg-white/5 border transition-all rounded-xl ${isEditing === u.id ? 'border-blue-500 bg-blue-500/5 shadow-lg shadow-blue-500/10' : 'border-white/5 hover:border-blue-500/30'}`}>
                                        <div className="flex items-center gap-4">
                                            <div className={`w-10 h-10 rounded-full flex items-center justify-center ${u.role === 'admin' ? 'bg-violet-500/20 text-violet-400' : 'bg-blue-500/20 text-blue-400'}`}>
                                                {u.role === 'admin' ? <Shield size={18} /> : <UserIcon size={18} />}
                                            </div>
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <span className="font-bold text-white">{u.username}</span>
                                                    {u.id === currentUser?.id && (
                                                        <span className="px-1.5 py-0.5 bg-green-500/20 text-green-400 text-[10px] rounded font-bold uppercase">You</span>
                                                    )}
                                                </div>
                                                <div className="text-xs text-gray-500">{u.email}</div>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-4">
                                            <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase tracking-wider ${u.role === 'admin' ? 'bg-violet-500/10 text-violet-400 border border-violet-500/20' : 'bg-blue-500/10 text-blue-400 border border-blue-500/20'}`}>
                                                {u.role}
                                            </span>
                                            <div className="flex items-center gap-1">
                                                <button
                                                    onClick={() => handleEditClick(u)}
                                                    className={`p-2 hover:bg-blue-500/20 rounded-lg transition-colors ${isEditing === u.id ? 'text-blue-400 bg-blue-500/10' : 'text-gray-500 hover:text-blue-400 opacity-0 group-hover:opacity-100'}`}
                                                    title="Edit User"
                                                >
                                                    <UserPlus size={16} />
                                                </button>
                                                {u.id !== currentUser?.id && u.username !== 'admin' && (
                                                    <button
                                                        onClick={() => handleDeleteUser(u.id)}
                                                        className="p-2 hover:bg-red-500/20 text-gray-500 hover:text-red-400 rounded-lg transition-colors opacity-0 group-hover:opacity-100"
                                                        title="Remove User"
                                                    >
                                                        <Trash2 size={16} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ))}

                                {users.length === 0 && (
                                    <div className="text-center py-8 text-gray-500 italic">No users found.</div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Add/Edit User Form Column */}
                    <div className="bg-white/5 border border-white/5 rounded-2xl p-6 h-fit sticky top-0">
                        <div className="flex items-center justify-between mb-6">
                            <div className="flex items-center gap-2">
                                {isEditing ? <UserPlus className="text-violet-400" size={18} /> : <Check className="text-blue-400" size={18} />}
                                <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                                    {isEditing ? 'Edit Operator' : 'Add New Operator'}
                                </h3>
                            </div>
                            {isEditing && (
                                <button
                                    onClick={handleCancelEdit}
                                    className="text-[10px] font-bold text-gray-500 hover:text-white transition-colors"
                                >
                                    CANCEL
                                </button>
                            )}
                        </div>

                        {error && (
                            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/20 rounded-lg flex gap-2 text-xs text-red-400">
                                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                                {error}
                            </div>
                        )}

                        {success && !isEditing && (
                            <div className="mb-4 p-3 bg-green-500/10 border border-green-500/20 rounded-lg flex gap-2 text-xs text-green-400">
                                <Check size={14} className="shrink-0 mt-0.5" />
                                {success}
                            </div>
                        )}

                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div>
                                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Username</label>
                                <input
                                    type="text"
                                    value={formData.username}
                                    onChange={e => setFormData({ ...formData, username: e.target.value })}
                                    className="w-full bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500/50"
                                    placeholder="operator_handle"
                                    required
                                />
                            </div>

                            <div>
                                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Email Contact</label>
                                <input
                                    type="email"
                                    value={formData.email}
                                    onChange={e => setFormData({ ...formData, email: e.target.value })}
                                    className="w-full bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500/50"
                                    placeholder="contact@example.com"
                                    required
                                />
                            </div>

                            <div>
                                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">
                                    {isEditing ? 'Update Password (leave blank to keep current)' : 'Password'}
                                </label>
                                <input
                                    type="password"
                                    value={formData.password}
                                    onChange={e => setFormData({ ...formData, password: e.target.value })}
                                    className="w-full bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500/50 shadow-inner"
                                    placeholder={isEditing ? '••••••••' : 'Set password'}
                                    required={!isEditing}
                                />
                            </div>

                            <div>
                                <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Privilege Level</label>
                                <div className="grid grid-cols-2 gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setFormData({ ...formData, role: 'user' })}
                                        className={`px-3 py-2 rounded-lg text-xs font-bold border transition-all ${formData.role === 'user' ? 'bg-blue-500/20 border-blue-500 text-blue-400' : 'bg-black/20 border-white/10 text-gray-500 hover:bg-white/5'}`}
                                    >
                                        USER
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFormData({ ...formData, role: 'admin' })}
                                        className={`px-3 py-2 rounded-lg text-xs font-bold border transition-all ${formData.role === 'admin' ? 'bg-violet-500/20 border-violet-500 text-violet-400' : 'bg-black/20 border-white/10 text-gray-500 hover:bg-white/5'}`}
                                    >
                                        ADMIN
                                    </button>
                                </div>
                            </div>

                            <button
                                type="submit"
                                disabled={isSubmitting}
                                className={`w-full mt-4 bg-gradient-to-r ${isEditing ? 'from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 shadow-violet-900/20' : 'from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 shadow-blue-900/20'} text-white font-bold py-3 rounded-xl transition-all shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center`}
                            >
                                {isSubmitting ? (
                                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                ) : (
                                    isEditing ? 'Save Changes' : 'Create Operator'
                                )}
                            </button>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default UserManager;
