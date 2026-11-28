/**
 * Centralized API utility for the KrakenRF frontend.
 * Provides the base URL and helper for authentication headers.
 */

const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
const protocol = typeof window !== 'undefined' ? window.location.protocol : 'http:';
const wsProtocol = protocol === 'https:' ? 'wss:' : 'ws:';

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || `${protocol}//${host}:3001`;
export const WS_URL = import.meta.env.VITE_WS_URL || `${wsProtocol}//${host}:3001`;

/**
 * Gets the standard headers for an authenticated API request.
 * @param token The user's JWT token.
 * @returns HeadersInit object.
 */
export function getAuthHeaders(token: string | null): HeadersInit {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json'
    };
    
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }
    
    return headers;
}

/**
 * Helper to construct an absolute API URL.
 * @param path The endpoint path (e.g., '/api/stations').
 * @returns Full URL string.
 */
export function apiUrl(path: string): string {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    return `${API_BASE_URL}${cleanPath}`;
}
