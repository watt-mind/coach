import type { Plugin } from 'chart.js'

const LINE_HEIGHT = 14

/**
 * Writes the latest value of a line at its right end. A dataset asks for it with
 * `endLabel: (value) => text`; the chart needs about 36px of `layout.padding.right`.
 */
export const endLabelsPlugin: Plugin<any> = {
  id: 'endLabels',
  afterDatasetsDraw(chart: any) {
    const labels = chart.data.datasets
      .flatMap((dataset: any, datasetIndex: number) => {
        if (!dataset.endLabel || !chart.isDatasetVisible(datasetIndex)) return []
        const index = dataset.data.findLastIndex((value: unknown) => value != null)
        const point = chart.getDatasetMeta(datasetIndex).data[index]
        if (!point) return []
        return [
          {
            text: dataset.endLabel(dataset.data[index]),
            x: point.x,
            y: point.y,
            color: dataset.endLabelColor || dataset.borderColor
          }
        ]
      })
      .sort((a: any, b: any) => a.y - b.y)

    const { ctx } = chart
    ctx.save()
    ctx.font = `600 12px 'Inter Variable', system-ui, sans-serif`
    ctx.textBaseline = 'middle'
    let previous = -Infinity
    for (const label of labels) {
      previous = Math.max(label.y, previous + LINE_HEIGHT)
      ctx.fillStyle = label.color
      ctx.fillText(label.text, label.x + 6, previous)
    }
    ctx.restore()
  }
}
