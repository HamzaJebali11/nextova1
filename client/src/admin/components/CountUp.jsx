import { useCountUp } from '../motion'

// a number that counts up once when it first appears (admin motion tokens); format: how to write it
export default function CountUp({ value, format = (v) => Math.round(v).toLocaleString('en-US') }) {
  const v = useCountUp(value)
  return <span className="tabular-nums">{format(v)}</span>
}
