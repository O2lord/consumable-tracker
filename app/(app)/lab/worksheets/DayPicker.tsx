"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DatePicker } from "@/components/ui/DatePicker";
import { worksheetEntryDaysAction } from "./actions";

interface Props {
  worksheetCode: string;
  day: string;
  /** The latest date that can be picked: today in Lagos. */
  max: string;
  /** The working location, so the marks are for the same place the page shows. */
  locationId: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The day view's date picker. Picking a date reloads the page on that day, keeping the open worksheet. Days on which this
 * worksheet has results are marked with a dot, read for the month on show each time the calendar opens or changes month.
 */
export function DayPicker({ worksheetCode, day, max, locationId }: Props) {
  const router = useRouter();
  const [marked, setMarked] = useState<string[]>([]);
  // Only the newest request may set the marks, so a slow answer for a month already left never shows.
  const newest = useRef(0);

  const loadMarks = async ({ year, month }: { year: number; month: number }) => {
    const ticket = ++newest.current;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const from = `${year}-${pad(month + 1)}-01`;
    const to = `${year}-${pad(month + 1)}-${pad(last)}`;
    try {
      const r = await worksheetEntryDaysAction({ worksheetCode, from, to, locationId });
      if (ticket === newest.current) setMarked(r.ok ? r.days : []);
    } catch {
      if (ticket === newest.current) setMarked([]);
    }
  };

  return (
    <DatePicker
      // A new day (from the arrows, a link or the back button) starts the picker over on that date.
      key={day}
      name="day"
      defaultValue={day}
      max={max}
      required
      ariaLabel="Day"
      wrapperClassName="w-44"
      markedDays={marked}
      markLabel="Has entries"
      onViewChange={(v) => void loadMarks(v)}
      onChange={(value) => {
        if (!value) return;
        router.push(`/lab/worksheets?${new URLSearchParams({ w: worksheetCode, day: value }).toString()}`);
      }}
    />
  );
}
