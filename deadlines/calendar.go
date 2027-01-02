// Package deadlines does the arithmetic of a plan: workdays, when each step
// starts and ends, what cannot slip, and the first date that fits. It is pure:
// it reads no clock, no database, and no model's answer.
package deadlines

import (
	"time"

	"go.laravel.com/date"
)

// Workday reports whether work is done on the day: not on a weekend, a Brazilian
// national holiday, or the Monday and Tuesday of carnival.
func Workday(day date.Date) bool {
	if weekday := day.Weekday(); weekday == time.Saturday || weekday == time.Sunday {
		return false
	}

	return HolidayOn(day) == ""
}

// Holiday names a day off, for the dictionaries.
type Holiday string

// The holidays of Brazil that fall on the same day every year.
var fixedHolidays = map[[2]int]Holiday{
	{1, 1}: "new_year", {4, 21}: "tiradentes", {5, 1}: "labor_day", {9, 7}: "independence", {10, 12}: "aparecida",
	{11, 2}: "all_souls", {11, 15}: "republic", {11, 20}: "black_awareness", {12, 25}: "christmas",
}

// HolidayOn returns the holiday of a day, or nothing. Carnival has two days.
func HolidayOn(day date.Date) Holiday {
	if holiday, found := fixedHolidays[[2]int{int(day.Month), day.Day}]; found {
		return holiday
	}
	// The ones that follow Easter.
	switch easter(day.Year).DaysUntil(day) {
	case -48, -47:
		return "carnival"
	case -2:
		return "good_friday"
	default:
		return ""
	}
}

// easter returns Easter Sunday by the anonymous Gregorian algorithm.
func easter(year int) date.Date {
	a, b, c := year%19, year/100, year%100
	d, e, f := b/4, b%4, (b+8)/25
	g := (b - f + 1) / 3
	h := (19*a + b - d - g + 15) % 30
	i, k := c/4, c%4
	l := (32 + 2*e + 2*i - h - k) % 7
	m := (a + 11*h + 22*l) / 451
	sum := h + l - 7*m + 114

	return date.Date{Year: year, Month: time.Month(sum / 31), Day: sum%31 + 1}
}

// NextWorkday returns the day itself when it is a workday, or the first one after.
func NextWorkday(day date.Date) date.Date {
	for !Workday(day) {
		day = day.AddDays(1)
	}

	return day
}

// Workdays counts the workdays from one day to another, both included. It is 0
// when the second comes first.
func Workdays(from, to date.Date) int {
	count := 0
	for day := from; !day.After(to); day = day.AddDays(1) {
		if Workday(day) {
			count++
		}
	}

	return count
}
