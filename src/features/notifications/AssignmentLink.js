import {createContext} from 'react';

// A single navigation intent shared by the office and field cabinets.
// Never persist task details or grant access outside the loaded task list.
export const AssignmentLink = createContext([null, null]);
