import {createContext} from 'react';

// One navigation intent for search hits and notifications. Access still comes
// from the already loaded company-scoped lists.
export const RecordFocus = createContext([null, null]);
