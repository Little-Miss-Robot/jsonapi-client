import { container } from './container';

/**
 * Makes a new auth instance
 */
export default function auth() {
    return container().make('auth');
}
