import type { Plugin } from 'chart.js'
import DataLabels from 'chartjs-plugin-datalabels'

/**
 * The plugin is typed for every chart type at once. Whether TypeScript accepts that for one chart
 * type depends on the order in which it checks the files, so the type is loosened here.
 */
export const ChartDataLabels = DataLabels as Plugin<any>
