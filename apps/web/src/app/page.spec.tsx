import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HomePage from './page';

describe('HomePage', () => {
  it('renders FlowDesk heading and organization roles', () => {
    render(<HomePage />);
    expect(screen.getByRole('heading', { name: 'FlowDesk' })).toBeInTheDocument();
    expect(screen.getByText('OWNER')).toBeInTheDocument();
    expect(screen.getByText('MEMBER')).toBeInTheDocument();
  });
});
