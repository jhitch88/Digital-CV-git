class CSVConverter {
    constructor() {
        this.originalData = [];
        this.initializeEventListeners();
    }

    initializeEventListeners() {
        const fileInput = document.getElementById('csvFile');
        const fileUploadArea = document.getElementById('fileUploadArea');

        fileInput.addEventListener('change', (e) => this.handleFileSelect(e));

        // Add drag and drop functionality
        fileUploadArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
            fileUploadArea.classList.add('drag-over');
        });

        fileUploadArea.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            fileUploadArea.classList.remove('drag-over');
        });

        fileUploadArea.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            fileUploadArea.classList.remove('drag-over');
            
            const files = e.dataTransfer.files;
            if (files.length > 0) {
                // Set the files to the input element
                fileInput.files = files;
                // Manually trigger the file processing
                this.handleFileSelect({ target: { files: files } });
            }
        });

        // Click anywhere on the upload area to trigger file selection
        fileUploadArea.addEventListener('click', (e) => {
            // Only trigger file input if we're not clicking on the file input itself
            if (e.target !== fileInput) {
                e.preventDefault();
                e.stopPropagation();
                fileInput.click();
            }
        });

        // Prevent the upload area click when clicking directly on the file input
        fileInput.addEventListener('click', (e) => {
            e.stopPropagation();
        });
    }

    handleFileSelect(event) {
        const file = event.target.files[0];
        if (!file) return;

        // Check file type and process accordingly
        const fileName = file.name.toLowerCase();
        
        if (fileName.endsWith('.xls') || fileName.endsWith('.xlsx')) {
            this.handleExcelFile(file);
        } else if (fileName.endsWith('.csv')) {
            this.handleCSVFile(file);
        } else {
            alert('Please select a .xls, .xlsx, or .csv file');
        }
    }

    handleExcelFile(file) {
        const reader = new FileReader();
        
        reader.onload = (e) => {
            try {
                // Parse Excel file using XLSX library
                const data = new Uint8Array(e.target.result);
                
                // Add more specific options for different Excel formats
                const workbook = XLSX.read(data, { 
                    type: 'array',
                    cellDates: true,  // Automatically parse dates
                    cellNF: false,    // Don't include number formats
                    cellText: false   // Don't include formatted text
                });
                
                console.log('Workbook loaded successfully. Sheets:', workbook.SheetNames);
                
                if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
                    alert('No worksheets found in the Excel file');
                    return;
                }
                
                // Get the first worksheet
                const firstSheetName = workbook.SheetNames[0];
                const worksheet = workbook.Sheets[firstSheetName];
                
                console.log('Processing worksheet:', firstSheetName);
                
                // Convert to JSON with headers - using defval to handle empty cells
                const jsonData = XLSX.utils.sheet_to_json(worksheet, { 
                    header: 1,
                    defval: '',  // Default value for empty cells
                    blankrows: false  // Skip blank rows
                });
                
                console.log('Raw data rows:', jsonData.length);
                
                if (jsonData.length === 0) {
                    alert('The Excel file appears to be empty');
                    return;
                }
                
                if (jsonData.length === 1) {
                    alert('The Excel file only contains headers but no data rows');
                    return;
                }
                
                // Convert to Papa Parse format (array of objects with headers)
                const headers = jsonData[0].map(header => header ? header.toString().trim() : '');
                const dataRows = jsonData.slice(1);
                
                this.originalData = dataRows.map((row, index) => {
                    const obj = {};
                    headers.forEach((header, colIndex) => {
                        if (header) {  // Only process non-empty headers
                            const cellValue = row[colIndex];
                            // Convert all values to strings, handling dates properly
                            if (cellValue instanceof Date) {
                                obj[header] = cellValue;
                            } else if (cellValue !== undefined && cellValue !== null) {
                                obj[header] = cellValue.toString().trim();
                            } else {
                                obj[header] = '';
                            }
                        }
                    });
                    return obj;
                }).filter(row => {
                    // Filter out completely empty rows
                    const hasData = Object.values(row).some(value => {
                        return value !== '' && value !== null && value !== undefined;
                    });
                    return hasData;
                });
                
                if (this.originalData.length === 0) {
                    alert('No valid data rows found in the Excel file');
                    return;
                }
                
                this.convertAndDownload(); // Directly convert and download
            } catch (error) {
                console.error('Detailed Excel parsing error:', error);
                
                // More specific error messages
                if (error.message.includes('Unsupported file')) {
                    alert('This file format is not supported. Please ensure you\'re using a valid .xls or .xlsx file.');
                } else if (error.message.includes('ZIP')) {
                    alert('Error reading Excel file: The file may be corrupted or password-protected.');
                } else {
                    alert('Error parsing Excel file: ' + error.message + '\n\nPlease check the browser console for more details.');
                }
            }
        };
        
        reader.onerror = () => {
            alert('Error reading the file. Please try again or check if the file is corrupted.');
        };
        
        // Read as array buffer for XLSX library
        reader.readAsArrayBuffer(file);
    }

    handleCSVFile(file) {
        // Ensure file is processed locally only
        Papa.parse(file, {
            header: true,
            skipEmptyLines: true,
            complete: (results) => {
                this.originalData = results.data;
                this.convertAndDownload(); // Directly convert and download
            },
            error: (error) => {
                alert('Error parsing CSV: ' + error.message);
            }
        });
    }

    // Transform data from your query CSV format to US Bank upload format
    transformDataForUSBank(data) {
        return data.map(row => {
            return {
                'Cardholder Card ID': '', // Empty as per your example
                'Participant ID': '', // Empty as per your example
                'New Card Passcode': '', // Empty as per your example
                'Upgrade': '', // Empty as per your example
                'Last Name': this.capitalizeValue(row['REQUEST_LN']),
                'First Name': this.capitalizeValue(row['REQUEST_FN']),
                'Middle Name': '', // Not in source data
                'Title': '', // Not in source data
                'Mailing Address Line 1': this.capitalizeValue(row['PIC_UP_PL2']),
                'Mailing Address Line 2': this.capitalizeValue(row['PU_APT']), // Apartment/Suite number
                'Reserved': '', // Empty as per your example
                'Mailing City': this.capitalizeValue(row['PIC_UP_CIT']), // City in PIC_UP_CIT
                'Mailing State': this.capitalizeValue(row['PIC_UP_ST']), // State in PIC_UP_ST
                'Mailing Country': 'US', // Hardcoded as per your example
                'Mailing Postal Code': row['PIC_UP_ZIP'] || '',
                'Date of Birth': this.formatDateOfBirth(row['Private']), // Convert date format
                'Social Security Number': '', // Not in source data
                'Driver\'s License Number': '', // Not in source data
                'Driver\'s License State': '', // Not in source data
                'Matricula Number': '', // Not in source data
                'Passport ID': '', // Not in source data
                'Passport Country': '', // Not in source data
                'US Citizen?': '', // Not in source data
                'Government ID Type': '', // Not in source data
                'Govt ID Number': '', // Not in source data
                'Govt ID State': '', // Not in source data
                'Govt ID Expiration Date': '', // Not in source data
                'Custom ID Type': '', // Not in source data
                'Custom ID Number': '', // Not in source data
                'Custom ID Type 2': '', // Not in source data
                'Custom ID 2 Number': '', // Not in source data
                'Custom ID Type 3': '', // Not in source data
                'Custom ID 3 Number': '', // Not in source data
                'Email Address': '', // Not in source data
                'Alternate Email': '', // Not in source data
                'Home Phone': '', // Not in source data
                'Office Phone': '', // Not in source data
                'Mobile Phone': '', // Not in source data
                'Fax': '', // Not in source data
                'Physical Address 1': this.capitalizeValue(row['FACIL_ADDR']),
                'Physical Address 2': this.capitalizeValue(row['FACIL_APT']), // Apartment/Suite number
                'Physical Address 3': '', // Not in source data
                'Physical City': this.capitalizeValue(row['FACIL_CITY']), // City in FACIL_CITY
                'Physical State': this.capitalizeValue(row['FACIL_ST']), // State in FACIL_ST
                'Physical Country': 'US', // Hardcoded as per your example
                'Physical Postal Code': row['FACIL_ZIP'] || '',
                'Employee ID': row['PIC_CODE'] || '', // Use PIC_CODE from original CSV
                'Store Number': '', // Not in source data
                'Employee Hire Date': '', // Not in source data
                'Employer State': '', // Not in source data
                'Card Type': '2', // Default to 2 since PIC_CODE is now used for Employee ID
                'Other Company Name': '', // Not in source data
                'Fourth Line Embossing': '', // Not in source data
                'Shipping Type': '', // Not in source data
                'Shipping Method': '', // Not in source data
                'Service Type': '', // Not in source data
                'Bulk Ship Business Address 1': '', // Not in source data
                'Bulk Ship Address 2': '', // Not in source data
                'Bulk Ship Address 3': '', // Not in source data
                'Bulk Ship City': '', // Not in source data
                'Bulk Ship State': '', // Not in source data
                'Bulk Ship Postal Code': '', // Not in source data
                'Third Party Billing': '', // Not in source data
                '1': '',
                '2': '',
                '3': '',
                '4': '',
                '5': '',
                '6': '',
                '7': '',
                '8': '',
                '9': '',
                '10': '',
                '11': '',
                '12': '',
                '13': '',
                '14': '',
                '15': '',
                '16': '',
                '17': '',
                '18': '',
                '19': '',
                '20': '',
                '21': '',
                '22': '',
                '23': '',
                '24': '',
                '25': '',
                '26': '',
                '27': '',
                '28': '',
                '29': '',
                '30': '',
                'Reference': row['PROV_AUTH'] || '' // Use PROV_AUTH field as reference
            };
        });
    }

    capitalizeValue(value) {
        if (!value) return '';
        return value.toString().toUpperCase();
    }

    formatDateOfBirth(dateValue) {
        if (!dateValue) return '';
        
        // Handle various date formats and convert to YYYYMMDD
        let date;
        
        // If it's already a Date object
        if (dateValue instanceof Date) {
            date = dateValue;
        }
        // If it's a number (Excel date serial number)
        else if (typeof dateValue === 'number') {
            // Excel dates are stored as days since January 1, 1900
            // But JavaScript dates are milliseconds since January 1, 1970
            // Excel's epoch is 25567 days before JavaScript's epoch
            const excelEpoch = new Date(1900, 0, 1);
            const jsEpoch = new Date(1970, 0, 1);
            const daysBetween = Math.floor((jsEpoch - excelEpoch) / (24 * 60 * 60 * 1000));
            
            // Convert Excel serial date to JavaScript date
            date = new Date((dateValue - daysBetween) * 24 * 60 * 60 * 1000);
        }
        // If it's a string
        else {
            const dateString = dateValue.toString();
            
            // Try to parse MM/DD/YYYY format (like 08/04/1991)
            if (dateString.includes('/')) {
                const parts = dateString.split('/');
                if (parts.length === 3) {
                    // Assume MM/DD/YYYY format
                    const month = parts[0].padStart(2, '0');
                    const day = parts[1].padStart(2, '0');
                    let year = parts[2];
                    
                    // Handle 2-digit years (assume 19xx for years 50-99, 20xx for 00-49)
                    if (year.length === 2) {
                        year = parseInt(year) >= 50 ? '19' + year : '20' + year;
                    }
                    
                    date = new Date(year, month - 1, day);
                }
            } 
            // Try to parse YYYY-MM-DD format
            else if (dateString.includes('-')) {
                date = new Date(dateString);
            }
            // Try to parse other formats
            else {
                date = new Date(dateString);
            }
        }
        
        // If date parsing failed, return original value as string
        if (!date || isNaN(date.getTime())) {
            return dateValue.toString();
        }
        
        // Format as YYYYMMDD (e.g., 20000101 for January 1, 2000)
        return date.getFullYear().toString() +
               (date.getMonth() + 1).toString().padStart(2, '0') +
               date.getDate().toString().padStart(2, '0');
    }

    formatDate(dateString) {
        if (!dateString) return '';
        
        // Try to parse various date formats and convert to US Bank format
        const date = new Date(dateString);
        if (isNaN(date.getTime())) return dateString; // Return original if can't parse
        
        // Format as MM/DD/YYYY (adjust based on US Bank requirements)
        return (date.getMonth() + 1).toString().padStart(2, '0') + '/' +
               date.getDate().toString().padStart(2, '0') + '/' +
               date.getFullYear();
    }

    formatAmount(amount) {
        if (!amount) return '0.00';
        
        // Remove any currency symbols and ensure proper decimal format
        const numAmount = parseFloat(amount.toString().replace(/[$,]/g, ''));
        return isNaN(numAmount) ? '0.00' : numAmount.toFixed(2);
    }

    convertAndDownload() {
        if (this.originalData.length === 0) {
            alert('No data to convert');
            return;
        }

        // Transform data for US Bank format
        const transformedData = this.transformDataForUSBank(this.originalData);

        // Define the exact column order as required by the bank
        const columnOrder = [
            'Cardholder Card ID', 'Participant ID', 'New Card Passcode', 'Upgrade',
            'Last Name', 'First Name', 'Middle Name', 'Title',
            'Mailing Address Line 1', 'Mailing Address Line 2', 'Reserved',
            'City', 'State', 'Country', 'Postal Code', 'Date of Birth',
            'Social Security Number', 'Driver\'s License Number', 'Driver\'s License State',
            'Matricula Number', 'Passport ID', 'Passport Country', 'US Citizen?',
            'Government ID Type', 'Govt ID Number', 'Govt ID State', 'Govt ID Expiration Date',
            'Custom ID Type', 'Custom ID Number', 'Custom ID Type 2', 'Custom ID 2 Number',
            'Custom ID Type 3', 'Custom ID 3 Number', 'Email Address', 'Alternate Email',
            'Home Phone', 'Office Phone', 'Mobile Phone', 'Fax',
            'Physical Address 1', 'Physical Address 2', 'Physical Address 3',
            'City', 'State', 'Country', 'Postal Code', 'Employee ID',
            'Store Number', 'Employee Hire Date', 'Employer State', 'Card Type',
            'Other Company Name', 'Fourth Line Embossing', 'Shipping Type',
            'Shipping Method', 'Service Type', 'Bulk Ship Business Address 1',
            'Bulk Ship Address 2', 'Bulk Ship Address 3', 'Bulk Ship City',
            'Bulk Ship State', 'Bulk Ship Postal Code', 'Third Party Billing',
            '1', '2', '3', '4', '5', '6', '7', '8', '9', '10',
            '11', '12', '13', '14', '15', '16', '17', '18', '19', '20',
            '21', '22', '23', '24', '25', '26', '27', '28', '29', '30',
            'Reference'
        ];

        // Create CSV manually to handle duplicate column names properly
        const header = columnOrder.join(',');
        const rows = transformedData.map(row => {
            const values = [
                row['Cardholder Card ID'] || '', row['Participant ID'] || '', row['New Card Passcode'] || '', row['Upgrade'] || '',
                row['Last Name'] || '', row['First Name'] || '', row['Middle Name'] || '', row['Title'] || '',
                row['Mailing Address Line 1'] || '', row['Mailing Address Line 2'] || '', row['Reserved'] || '',
                row['Mailing City'] || '', row['Mailing State'] || '', row['Mailing Country'] || '', row['Mailing Postal Code'] || '', 
                row['Date of Birth'] || '', row['Social Security Number'] || '', row['Driver\'s License Number'] || '', row['Driver\'s License State'] || '',
                row['Matricula Number'] || '', row['Passport ID'] || '', row['Passport Country'] || '', row['US Citizen?'] || '',
                row['Government ID Type'] || '', row['Govt ID Number'] || '', row['Govt ID State'] || '', row['Govt ID Expiration Date'] || '',
                row['Custom ID Type'] || '', row['Custom ID Number'] || '', row['Custom ID Type 2'] || '', row['Custom ID 2 Number'] || '',
                row['Custom ID Type 3'] || '', row['Custom ID 3 Number'] || '', row['Email Address'] || '', row['Alternate Email'] || '',
                row['Home Phone'] || '', row['Office Phone'] || '', row['Mobile Phone'] || '', row['Fax'] || '',
                row['Physical Address 1'] || '', row['Physical Address 2'] || '', row['Physical Address 3'] || '',
                row['Physical City'] || '', row['Physical State'] || '', row['Physical Country'] || '', row['Physical Postal Code'] || '', 
                row['Employee ID'] || '', row['Store Number'] || '', row['Employee Hire Date'] || '', row['Employer State'] || '', row['Card Type'] || '',
                row['Other Company Name'] || '', row['Fourth Line Embossing'] || '', row['Shipping Type'] || '',
                row['Shipping Method'] || '', row['Service Type'] || '', row['Bulk Ship Business Address 1'] || '',
                row['Bulk Ship Address 2'] || '', row['Bulk Ship Address 3'] || '', row['Bulk Ship City'] || '',
                row['Bulk Ship State'] || '', row['Bulk Ship Postal Code'] || '', row['Third Party Billing'] || '',
                row['1'] || '', row['2'] || '', row['3'] || '', row['4'] || '', row['5'] || '', row['6'] || '', row['7'] || '', row['8'] || '', row['9'] || '', row['10'] || '',
                row['11'] || '', row['12'] || '', row['13'] || '', row['14'] || '', row['15'] || '', row['16'] || '', row['17'] || '', row['18'] || '', row['19'] || '', row['20'] || '',
                row['21'] || '', row['22'] || '', row['23'] || '', row['24'] || '', row['25'] || '', row['26'] || '', row['27'] || '', row['28'] || '', row['29'] || '', row['30'] || '',
                row['Reference'] || ''
            ];
            
            // Escape commas and quotes in values
            return values.map(value => {
                const stringValue = String(value);
                if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
                    return '"' + stringValue.replace(/"/g, '""') + '"';
                }
                return stringValue;
            }).join(',');
        });

        const csv = [header, ...rows].join('\n');

        // Generate filename with current date in MMDDYY format
        const now = new Date();
        const month = (now.getMonth() + 1).toString().padStart(2, '0');
        const day = now.getDate().toString().padStart(2, '0');
        const year = now.getFullYear().toString().slice(-2); // Last 2 digits of year
        const filename = `File Upload ${month}${day}${year}.csv`;

        // Create download
        this.downloadCSV(csv, filename);

        // Clear data from memory for HIPAA compliance
        this.clearData();
    }

    downloadCSV(csvContent, filename) {
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        
        if (link.download !== undefined) {
            const url = URL.createObjectURL(blob);
            link.setAttribute('href', url);
            link.setAttribute('download', filename);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            
            // Clean up the URL object for memory management
            URL.revokeObjectURL(url);
        } else {
            console.error('Browser does not support download attribute');
            alert('Your browser does not support automatic downloads. Please copy the CSV data manually.');
        }
    }

    clearData() {
        // Clear all data from memory for HIPAA compliance
        this.originalData = [];
        document.getElementById('csvFile').value = '';
        
        // Clear console to remove any potentially sensitive debug information
        if (console && console.clear) {
            console.clear();
        }
        
        console.log('Data cleared for HIPAA compliance');
    }
}

// Initialize the converter when the page loads
document.addEventListener('DOMContentLoaded', () => {
    new CSVConverter();
});