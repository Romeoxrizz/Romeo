// Replace or extend these synchronous functions with functions from your JS libraries.
export default {
  distance: ({ x, y }) => Math.hypot(x, y),
  format_money: ({ amount, currency }) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount),
}
