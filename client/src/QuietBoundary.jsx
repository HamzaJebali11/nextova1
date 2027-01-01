import { Component } from 'react'
import { reportError } from './lib/errorReport'

// For optional extras (recent-order pop-up, exit offer): if one fails (for example its file is gone after a deploy),
// it is left out and the page goes on. The error is still reported once. Round 22, B2.
export default class QuietBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error) {
    reportError('boundary', `optional part: ${error?.message || error}`, error?.stack)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}
