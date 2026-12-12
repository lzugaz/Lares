export const MAKE_CHART_GUIDE = `# make_chart

Pass rows as objects (or CSV/TSV text, or data_path) and a chart type. Leave x and y out and the
first text/date column becomes x and the numeric columns become y. Wide data (several y columns)
and long data (a series column) both work. Numbers like "$1,234", "12%" and "1.2k" and dates like
"Jan 2026", "2026-01" and "1/15/2026" are read for you; the order of your rows is kept.

Types, each with the arguments that matter:
- line: trend over time. {type:"line", data, x:"month", y:["revenue","costs"]}
- area, stacked_area: volume over time; several series stack. {type:"area", data}
- bar: one value per category. {type:"bar", data, x:"region", y:"sales"}; with series it groups, add stacked:true to stack, horizontal:true to lay it down
- horizontal_bar: ranking with long names, sorted high to low. {type:"horizontal_bar", data, x:"product", y:"units"}
- grouped_bar, stacked_bar, percent_stacked_bar: a series column or several y columns split each bar. {type:"stacked_bar", data, x:"region", y:"sales", series:"quarter"}
- pie, donut: shares of a whole, at most 8 slices. {type:"donut", data, x:"channel", y:"visits"}
- scatter: two numbers per row; size makes it a bubble chart. {type:"scatter", data, x:"height", y:"weight", series:"group", size:"age"}
- histogram: spread of one number. {type:"histogram", data, x:"score"}
- heatmap: a value for each pair of categories. {type:"heatmap", data, x:"quarter", series:"region", y:"sales"}; wide data works too
- box: spread of a number per group. {type:"box", data, x:"day", y:"minutes"}
- combo: first y as bars, the others as lines. {type:"combo", data, x:"month", y:["revenue","margin"]}
- kpi: the latest value as a big number with its change and a small trend. {type:"kpi", data, x:"month", y:"revenue"}

Options: title, subtitle, value_format (number|currency|percent|compact), currency ("EUR"), sort (none|asc|desc),
x_label, y_label, annotate_last (label where each line ends). Currency and percent are inferred from "$" and "%" in the data.
Do not stack two measures on one chart axis when they differ in scale; make two charts.
`;
