export function getTimeBasedGreeting(timezone?: string | null, now = new Date()) {
  let hour = now.getHours();
  if (timezone) {
    try {
      const formatted = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(now);
      const zonedHour = Number(formatted);
      if (Number.isInteger(zonedHour) && zonedHour >= 0 && zonedHour < 24) hour = zonedHour;
    } catch { /* Use the device hour for an unsupported zone. */ }
  }
  if (hour >= 5 && hour < 12) return { text: 'Good Morning', icon: 'sunny-outline' } as const;
  if (hour >= 12 && hour < 17) return { text: 'Good Afternoon', icon: 'sunny-outline' } as const;
  if (hour >= 17 && hour < 21) return { text: 'Good Evening', icon: 'partly-sunny-outline' } as const;
  return { text: 'Good Night', icon: 'moon-outline' } as const;
}
